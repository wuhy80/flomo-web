/**
 * Tests for the real network client, over real HTTP.
 *
 * `MemoryStore` is a fine fake for the vault's logic, but it skips everything
 * `GitHubContentsStore` actually does: URL construction, base64 round-tripping of
 * UTF-8, the blob sha, branch placement, status mapping and message extraction.
 * None of that was covered before this file existed.
 *
 * So the client is driven against a local server that speaks the Contents API —
 * including the two behaviours that are easy to get wrong and impossible to see
 * with an in-memory fake: GitHub wraps base64 at 60 characters, and a write that
 * presents a stale sha is refused.
 */

import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import type { IncomingMessage, Server, ServerResponse } from 'node:http'
import { after, beforeEach, describe, it } from 'node:test'

import { GitHubConflictError, GitHubContentsStore, GitHubError, RECOMMENDED_MAX_BYTES } from '../src/index.ts'

/** One stored blob. */
interface Entry {
  text: string
  sha: string
}

/** A recorded request, for asserting on what the client actually sent. */
interface Recorded {
  method: string
  url: string
  body: unknown
  auth: string | undefined
}

/**
 * Write a JSON response.
 * @param res - the response.
 * @param status - the status code.
 * @param body - the payload.
 */
function json(res: ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body)
  res.writeHead(status, {
    'content-type': 'application/json',
    'content-length': Buffer.byteLength(text),
  })
  res.end(text)
}

/**
 * Read a request body as JSON.
 * @param req - the request.
 * @returns the parsed body, or undefined.
 */
async function readBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = []
  for await (const chunk of req) chunks.push(chunk as Buffer)
  const raw = Buffer.concat(chunks).toString('utf8')
  return raw === '' ? undefined : JSON.parse(raw)
}

/**
 * Wrap base64 the way GitHub does, so the decoder's whitespace handling is
 * exercised rather than assumed.
 * @param base64 - the unwrapped payload.
 * @returns the payload with a newline every 60 characters.
 */
function wrap(base64: string): string {
  return (base64.match(/.{1,60}/g) ?? []).join('\n')
}

/** A minimal but faithful Contents API. */
class FakeGitHub {
  readonly files = new Map<string, Entry>()
  readonly requests: Recorded[] = []
  base = ''
  private seq = 0
  private server: Server | undefined

  /** @returns the port the server chose. */
  async start(): Promise<void> {
    const server = createServer((req, res) => {
      void this.handle(req, res)
    })
    this.server = server
    await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready))
    const address = server.address()
    if (address === null || typeof address === 'string') throw new Error('no port')
    this.base = `http://127.0.0.1:${address.port}`
  }

  /** Stop listening. */
  stop(): void {
    this.server?.close()
  }

  /** Forget everything, between tests. */
  reset(): void {
    this.files.clear()
    this.requests.length = 0
    this.seq = 0
  }

  /**
   * @param req - the request.
   * @param res - the response.
   */
  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://localhost')
    this.requests.push({
      method: req.method ?? 'GET',
      url: `${url.pathname}${url.search}`,
      body: req.method === 'PUT' ? await readBody(req) : undefined,
      auth: typeof req.headers.authorization === 'string' ? req.headers.authorization : undefined,
    })

    if (/^\/repos\/[^/]+\/[^/]+$/.test(url.pathname)) {
      const owner = url.pathname.split('/')[2]
      return json(res, 200, { default_branch: 'trunk', private: true, owner: { login: owner } })
    }

    const match = /^\/repos\/([^/]+)\/([^/]+)\/contents\/(.+)$/.exec(url.pathname)
    if (match === null) return json(res, 404, { message: 'Not Found' })
    const path = decodeURIComponent(match[3] ?? '')

    if (req.method === 'GET') {
      const entry = this.files.get(path)
      if (entry !== undefined) {
        return json(res, 200, {
          content: wrap(Buffer.from(entry.text, 'utf8').toString('base64')),
          sha: entry.sha,
        })
      }
      const children = [...this.files.entries()].filter(([name]) =>
        name.startsWith(`${path}/`),
      )
      if (children.length === 0) return json(res, 404, { message: 'Not Found' })
      return json(
        res,
        200,
        children.map(([name, child]) => ({
          type: 'file',
          name: name.slice(path.length + 1),
          path: name,
          sha: child.sha,
        })),
      )
    }

    if (req.method === 'PUT') {
      const payload = (this.requests.at(-1)?.body ?? {}) as {
        content?: string
        sha?: string
        branch?: string
      }
      const existing = this.files.get(path)

      if (payload.sha !== undefined) {
        if (existing === undefined || existing.sha !== payload.sha) {
          return json(res, 409, { message: 'sha does not match' })
        }
      } else if (existing !== undefined) {
        return json(res, 422, { message: 'sha was not supplied' })
      }

      this.seq += 1
      const sha = `sha-${this.seq}`
      this.files.set(path, {
        text: Buffer.from(payload.content ?? '', 'base64').toString('utf8'),
        sha,
      })
      return json(res, 200, { content: { sha } })
    }

    return json(res, 405, { message: 'Method Not Allowed' })
  }
}

const github = new FakeGitHub()

/**
 * Build a client pointed at the fake.
 * @param options - branch, fetch and retry-schedule overrides.
 * @returns the client.
 */
function client(
  options: { branch?: string; fetchImpl?: typeof fetch; retryDelays?: readonly number[] } = {},
): GitHubContentsStore {
  return new GitHubContentsStore({
    token: 'ghp_secret',
    owner: 'me',
    repo: 'flomo-data',
    apiBase: github.base,
    ...(options.branch ? { branch: options.branch } : {}),
    ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
    ...(options.retryDelays ? { retryDelays: options.retryDelays } : {}),
  })
}

beforeEach(() => {
  github.reset()
})
after(() => {
  github.stop()
})
await github.start()

describe('contents client', () => {
  it('revalidates with the response ETag and falls back safely when a condition is rejected', async () => {
    const validators: (string | null)[] = []
    const etag = 'W/"document-1"'
    const store = client({
      fetchImpl: async (_url, init) => {
        validators.push(new Headers(init?.headers).get('if-none-match'))
        if (validators.length === 2) return new Response(null, { status: 304 })
        if (validators.length === 3) return new Response(null, { status: 412 })
        if (validators.length === 6) return new Response(null, { status: 404 })
        return Response.json({ content: btoa('snapshot'), sha: 'abc' }, { headers: { etag } })
      },
    })
    const first = await store.readText('todo.json')
    assert.deepEqual(first, { text: 'snapshot', sha: 'abc', etag })
    assert.equal(await store.readText('todo.json', first), first)
    assert.deepEqual(await store.readText('todo.json', first), first)
    await store.readText('todo.json', { ...first!, etag: '*' })
    assert.equal(await store.readText('todo.json', first), null)
    assert.deepEqual(validators, [null, etag, etag, null, null, etag])
  })

  it('returns null for a missing file rather than throwing', async () => {
    assert.equal(await client().readText('vault.json'), null)
  })

  it('decodes GitHub base64, including its line wrapping, as UTF-8', async () => {
    // A body long enough to wrap, with characters that are multi-byte in UTF-8 —
    // the two things a naive atob/btoa round-trip gets wrong.
    const text = `第一条 #标签 ${'很长的正文。'.repeat(30)} 🎉`
    github.files.set('vault.json', { text, sha: 'sha-a' })

    const file = await client().readText('vault.json')
    assert.equal(file?.text, text, 'wrapping must not corrupt the payload')
    assert.equal(file?.sha, 'sha-a')
  })

  it('sends the token on every request', async () => {
    await client().readText('vault.json')
    await client().listDir('data')
    assert.ok(github.requests.length >= 2)
    for (const request of github.requests) {
      assert.equal(request.auth, 'Bearer ghp_secret', `${request.url} carried no credentials`)
    }
  })

  it('creates a file and returns the new sha', async () => {
    const sha = await client().writeText('a.json', '内容', { message: 'flomo: seed' })
    assert.equal(sha, 'sha-1')
    assert.equal(github.files.get('a.json')?.text, '内容', 'the server received real UTF-8')

    const body = github.requests.at(-1)?.body as { message?: string; sha?: string }
    assert.equal(body.message, 'flomo: seed')
    assert.equal(body.sha, undefined, 'a create must not present a sha')
  })

  it('updates a file when the sha matches', async () => {
    const first = await client().writeText('a.json', 'old', { message: 'seed' })
    const second = await client().writeText('a.json', 'new', { sha: first, message: 'edit' })
    assert.equal(second, 'sha-2')
    assert.equal(github.files.get('a.json')?.text, 'new')
  })

  it('reports a lost race as a conflict, not a generic failure', async () => {
    await client().writeText('a.json', 'old', { message: 'seed' })

    // Someone else moved the blob on.
    await assert.rejects(
      () => client().writeText('a.json', 'mine', { sha: 'sha-stale', message: 'edit' }),
      (error: unknown) => {
        assert.ok(error instanceof GitHubConflictError, 'the caller must be able to retry')
        assert.equal(error.status, 409)
        return true
      },
    )
  })

  it('reports creating over an existing file as a conflict too', async () => {
    await client().writeText('a.json', 'old', { message: 'seed' })
    await assert.rejects(
      () => client().writeText('a.json', 'clobber', { message: 'seed' }),
      GitHubConflictError,
    )
  })

  it('lists a directory and returns nothing for a missing one', async () => {
    await client().writeText('data/2026-01.json', 'x', { message: 'seed' })
    await client().writeText('data/2026-02.json', 'y', { message: 'seed' })

    const entries = await client().listDir('data')
    assert.deepEqual(
      entries.map((entry) => entry.name).sort(),
      ['2026-01.json', '2026-02.json'],
    )
    assert.equal(entries[0]?.path, 'data/2026-01.json')

    assert.deepEqual(await client().listDir('nothing-here'), [])
  })

  it('puts the branch in the ref for reads and in the body for writes', async () => {
    const store = client({ branch: 'notes' })
    await store.readText('vault.json')
    await store.listDir('data')
    await store.writeText('a.json', 'x', { message: 'seed' })

    const read = github.requests.find((r) => r.method === 'GET' && r.url.includes('vault.json'))
    assert.match(read?.url ?? '', /\?ref=notes$/, 'reads must select the branch')

    const list = github.requests.find((r) => r.method === 'GET' && r.url.includes('/data'))
    assert.match(list?.url ?? '', /\?ref=notes$/)

    const write = github.requests.find((r) => r.method === 'PUT')
    assert.ok(
      !(write?.url ?? '').includes('ref='),
      'the Contents API takes the branch in the body, not the query',
    )
    assert.equal((write?.body as { branch?: string }).branch, 'notes')
  })

  it('checks repository access at connect time', async () => {
    const check = await client().verifyAccess()
    assert.deepEqual(check, { ok: true })
    const meta = github.requests.find((r) => r.url.endsWith('/repos/me/flomo-data'))
    assert.ok(meta !== undefined, 'the metadata call happened')
    assert.ok(!meta.url.includes('ref='), 'no branch ref on the repo endpoint')
    assert.equal(meta.auth, 'Bearer ghp_secret')
  })

  it('rejects public and organization-internal repositories before connecting', async () => {
    for (const metadata of [
      { private: false },
      { private: true, visibility: 'internal' },
      { private: true, visibility: 'public' },
    ]) {
      const store = client({
        fetchImpl: async () => Response.json({ owner: { login: 'me' }, ...metadata }),
      })
      const check = await store.verifyAccess()
      assert.equal(check.ok, false)
      assert.equal(check.reason, 'not-private')
      assert.match(check.message ?? '', /私有仓库/)
    }
  })

  it('requires positive confirmation of ownership and privacy from GitHub', async () => {
    for (const body of [
      'invalid JSON', 'null', '{"private":true}', '{"owner":{"login":"me"}}',
      '{"owner":{"login":9},"private":true}', '{"owner":{"login":"me"},"private":"true"}',
    ]) {
      const store = client({ fetchImpl: async () => new Response(body) })
      assert.equal((await store.verifyAccess()).reason, 'invalid-metadata')
    }
    const store = client({
      fetchImpl: async () => Response.json({ owner: { login: 'Me' }, private: true, visibility: 'private' }),
    })
    assert.deepEqual(await store.verifyAccess(), { ok: true })
  })

  it('explains a bad token instead of throwing it at the user', async () => {
    const failing = client({
      fetchImpl: (async () =>
        new Response(JSON.stringify({ message: 'Bad credentials' }), {
          status: 401,
        })) as unknown as typeof fetch,
    })
    const check = await failing.verifyAccess()
    assert.equal(check.ok, false)
    assert.equal(check.reason, 'bad-token')
    assert.match(check.message ?? '', /重新生成/)
  })

  it('tells a missing repository from a bad token', async () => {
    const failing = client({
      fetchImpl: (async () =>
        new Response(JSON.stringify({ message: 'Not Found' }), {
          status: 404,
        })) as unknown as typeof fetch,
    })
    const check = await failing.verifyAccess()
    assert.equal(check.ok, false)
    assert.equal(check.reason, 'no-repo')
  })

  it('refuses a repository that belongs to somebody else', async () => {
    const impostor = client({
      fetchImpl: (async () =>
        new Response(JSON.stringify({ owner: { login: 'someone-else' } }), {
          status: 200,
        })) as unknown as typeof fetch,
    })
    const check = await impostor.verifyAccess()
    assert.equal(check.ok, false)
    assert.equal(check.reason, 'owner-mismatch')
    assert.match(check.message ?? '', /someone-else/)
  })

  it('reports an unreachable GitHub as a network problem', async () => {
    const offline = client({
      retryDelays: [],
      fetchImpl: (async () => {
        throw new TypeError('fetch failed')
      }) as unknown as typeof fetch,
    })
    const check = await offline.verifyAccess()
    assert.equal(check.ok, false)
    assert.equal(check.reason, 'network')
  })

  it('surfaces the API message rather than only the status', async () => {
    const failing = client({
      fetchImpl: (async () =>
        new Response(JSON.stringify({ message: 'Bad credentials' }), {
          status: 401,
        })) as unknown as typeof fetch,
    })

    await assert.rejects(
      () => failing.readText('vault.json'),
      (error: unknown) => {
        assert.ok(error instanceof GitHubError)
        assert.equal(error.status, 401)
        assert.match(error.message, /Bad credentials/, 'the status alone is not actionable')
        return true
      },
    )
  })

  it('refuses an oversized payload without touching the network', async () => {
    const before = github.requests.length
    const huge = 'x'.repeat(RECOMMENDED_MAX_BYTES + 1)

    await assert.rejects(
      () => client().writeText('a.json', huge, { message: 'seed' }),
      (error: unknown) => {
        assert.ok(error instanceof GitHubError)
        assert.equal(error.status, 413)
        return true
      },
    )
    assert.equal(
      github.requests.length,
      before,
      'the shard is checked before it is uploaded, not after',
    )
  })

  it('rejects a response that names a directory where a file was expected', async () => {
    const confusing = client({
      fetchImpl: (async () =>
        new Response(JSON.stringify([{ type: 'file', name: 'x', path: 'x' }]), {
          status: 200,
        })) as unknown as typeof fetch,
    })

    await assert.rejects(
      () => confusing.readText('data'),
      /缺少 content\/sha 字段/,
      'a directory listing must not be silently read as an empty file',
    )
  })

  it('reads a file over 1 MB through the git blobs API, not a raw content reload', async () => {
    // What GitHub does for any file over 1 MB: `content: ""`, `encoding: "none"`.
    // Reloading the contents endpoint with the raw media type is what the docs
    // suggest, but it answered with the metadata document itself — fields named
    // name/path/sha/size/url/... then got decoded as the picture. The git blob
    // endpoint keyed by sha is unambiguous, so that is what the fallback uses.
    const urls: string[] = []
    const big = client({
      fetchImpl: (async (input: unknown) => {
        const url = String(input)
        urls.push(url)
        if (url.includes('/git/blobs/')) {
          return new Response(
            JSON.stringify({ content: Buffer.from([1, 2, 3]).toString('base64'), encoding: 'base64' }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          )
        }
        return new Response(
          JSON.stringify({
            content: '',
            encoding: 'none',
            sha: 'sha-big',
            name: 'photo.jpg',
            path: 'media/2026-12-16/photo.jpg',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )
      }) as unknown as typeof fetch,
    })

    const blob = await big.readBlob('media/2026-12-16/photo.jpg')
    assert.deepEqual([...(blob?.bytes ?? [])], [1, 2, 3])
    assert.equal(blob?.sha, 'sha-big', 'the sha still comes from the contents answer')
    assert.equal(urls.length, 2, 'contents JSON first, git blob second')
    assert.match(urls[1] ?? '', /\/git\/blobs\/sha-big$/)
  })
})

describe('deadlines and retries', () => {
  /** A response as GitHub sends one on a bad day.
   * @param status - the status code.
   * @param headers - any rate-limit headers.
   * @returns the response. */
  const failure = (status: number, headers: Record<string, string> = {}) =>
    new Response(JSON.stringify({ message: `GitHub said ${status}` }), { status, headers })

  /** The good answer to a read.
   * @returns a 200 with a file in it. */
  const ok = () =>
    new Response(JSON.stringify({ content: Buffer.from('回来了').toString('base64'), sha: 'sha-1' }))

  it('gives every request a deadline, and reports the deadline when it fires', async () => {
    let calls = 0
    const hung = client({
      retryDelays: [0],
      fetchImpl: ((_input: unknown, init: RequestInit) => {
        calls += 1
        assert.ok(init.signal instanceof AbortSignal, 'a request without a signal can hang forever')
        // What fetch rejects with when AbortSignal.timeout fires. Waiting the
        // real 30 s to see it would be the only alternative.
        return Promise.reject(new DOMException('The operation was aborted due to timeout', 'TimeoutError'))
      }) as unknown as typeof fetch,
    })

    await assert.rejects(
      () => hung.readText('vault.json'),
      (error: unknown) => {
        assert.ok(error instanceof GitHubError, 'a deadline is an ordinary GitHubError to the caller')
        assert.equal(error.status, 0)
        assert.match(error.message, /超时/)
        return true
      },
    )
    assert.equal(calls, 1, 'a read that already waited out its deadline is not tried again')
  })

  it('tells an exhausted quota when it comes back, in units a person reads', async () => {
    const limited = client({
      fetchImpl: (async () => failure(403, {
        'x-ratelimit-remaining': '0',
        'x-ratelimit-reset': String(Math.floor(Date.now() / 1000) + 20 * 60),
        'retry-after': '1200',
      })) as unknown as typeof fetch,
    })

    await assert.rejects(
      () => limited.readText('vault.json'),
      (error: unknown) => {
        assert.ok(error instanceof GitHubError)
        assert.equal(error.status, 403)
        assert.match(error.message, /配额/)
        assert.match(error.message, /20 分钟/)
        return true
      },
    )
  })

  it('retries a read that failed transiently, then returns the good answer', async () => {
    let calls = 0
    const flaky = client({
      retryDelays: [0],
      fetchImpl: (async () => {
        calls += 1
        return calls === 1 ? failure(503) : ok()
      }) as unknown as typeof fetch,
    })

    assert.equal((await flaky.readText('vault.json'))?.text, '回来了')
    assert.equal(calls, 2, 'one retry, then the good answer')
  })

  it('retries a dropped connection', async () => {
    let calls = 0
    const flaky = client({
      retryDelays: [0],
      fetchImpl: (async () => {
        calls += 1
        if (calls === 1) throw new TypeError('fetch failed')
        return ok()
      }) as unknown as typeof fetch,
    })

    assert.equal((await flaky.readText('vault.json'))?.sha, 'sha-1')
    assert.equal(calls, 2)
  })

  it('honours a Retry-After GitHub actually sent', { timeout: 3_000 }, async () => {
    let calls = 0
    const limited = client({
      retryDelays: [60_000],
      fetchImpl: (async () => {
        calls += 1
        return calls === 1 ? failure(429, { 'retry-after': '0' }) : ok()
      }) as unknown as typeof fetch,
    })

    // The schedule says a minute; the header says now. The test finishing
    // inside its three-second budget is the proof of which one was used.
    assert.equal((await limited.readText('vault.json'))?.sha, 'sha-1')
    assert.equal(calls, 2)
  })

  it('does not sit out a long Retry-After', async () => {
    let calls = 0
    const limited = client({
      fetchImpl: (async () => {
        calls += 1
        return failure(429, { 'retry-after': '120' })
      }) as unknown as typeof fetch,
    })

    await assert.rejects(
      () => limited.readText('vault.json'),
      (error: unknown) => error instanceof GitHubError && error.status === 429,
    )
    assert.equal(calls, 1, 'two minutes of silence is the user’s to spend, not the client’s')
  })

  it('surfaces the last failure once its retries are spent', async () => {
    let calls = 0
    const broken = client({
      retryDelays: [0, 0],
      fetchImpl: (async () => {
        calls += 1
        return failure(500)
      }) as unknown as typeof fetch,
    })

    await assert.rejects(
      () => broken.readText('vault.json'),
      (error: unknown) => error instanceof GitHubError && error.status === 500,
    )
    assert.equal(calls, 3, 'the first attempt plus two retries')
  })

  it('never retries a write on its own', async () => {
    let calls = 0
    const broken = client({
      retryDelays: [0, 0],
      fetchImpl: (async () => {
        calls += 1
        return failure(503)
      }) as unknown as typeof fetch,
    })

    await assert.rejects(
      () => broken.writeText('a.json', 'x', { message: 'flomo: seed' }),
      (error: unknown) => error instanceof GitHubError && error.status === 503,
    )
    assert.equal(calls, 1, 'a write that failed may still have landed; repeating it is the conflict path’s call')
  })

  it('does not retry a 4xx that says what is wrong', async () => {
    let calls = 0
    const denied = client({
      retryDelays: [0, 0],
      fetchImpl: (async () => {
        calls += 1
        return failure(401)
      }) as unknown as typeof fetch,
    })

    await assert.rejects(() => denied.readText('vault.json'), GitHubError)
    assert.equal(calls, 1, 'a bad token is not going to become a good one in two seconds')
  })
})
