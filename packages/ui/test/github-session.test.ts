/**
 * Tests for the browser session.
 *
 * Two halves. The cache wiring is checked against a stubbed `fetch` that answers
 * only what the probe needs. The editing half runs against an in-memory Contents
 * API, so the real network client and a real encrypted vault are in the path —
 * which is the point, because that is the route every note takes.
 */

import assert from 'node:assert/strict'
import { afterEach, beforeEach, describe, it } from 'node:test'

import { FlomoVault, MemoryCacheArea } from '@flomo/core'
import { MemoryStore } from '@flomo/core/testing'

import { loadTrust, saveTrust } from '../src/device-trust.ts'
import { GitHubVaultSession } from '../src/github-session.ts'

const originalFetch = globalThis.fetch

// Use the core's fixture work factor only for this test context. The real vault
// still creates a new key and exercises encryption, decryption and recovery.
beforeEach(t => {
  assert.ok('mock' in t)
  const { create, reinitialize } = FlomoVault
  const createFixture: typeof create = (store, password, iterations = 1_000) =>
    create(store, password, iterations)
  const resetFixture: typeof reinitialize = (store, password, iterations = 1_000, now) =>
    reinitialize(store, password, iterations, now)
  t.mock.method(FlomoVault, 'create', createFixture)
  t.mock.method(FlomoVault, 'reinitialize', resetFixture)
})

// Simulate an exhausted read deadline. The core HTTP suite independently tests
// retries for dropped connections, so no real backoff belongs in these tests.
const readTimeout = () => new DOMException('network timeout', 'TimeoutError')

/**
 * Every session a test built, so cleanup cannot depend on the test reaching its
 * last line.
 *
 * This is not tidiness. A session with a pending auto-save holds a live timer, and
 * a failing assertion throws past the `dispose()` at the end of the test — so the
 * runner then waits out the whole debounce before it can exit. The first version
 * of these tests reported a 60-second duration for that exact reason, which turns
 * one broken assertion into a stalled CI job.
 */
const liveSessions: GitHubVaultSession[] = []

afterEach(() => {
  globalThis.fetch = originalFetch
  for (const session of liveSessions.splice(0)) session.dispose()
})

/**
 * Replace the global fetch for the duration of one test.
 * @param handler - maps a URL to a response.
 */
function stubFetch(handler: (url: string) => Response): void {
  globalThis.fetch = (async (input: unknown) =>
    handler(String(input))) as unknown as typeof fetch
}

/**
 * Build a JSON response.
 * @param body - the payload.
 * @returns the response.
 */
function json(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })
}

/** A minimal but structurally valid `vault.json`, base64-encoded as GitHub sends it. */
function vaultFile(): Response {
  const header = {
    v: 1,
    kdf: { algo: 'PBKDF2-SHA256', iterations: 1_000, salt: 'AAAAAAAAAAAAAAAAAAAAAA==' },
    check: { iv: 'AAAAAAAAAAAAAAAA', ct: 'AAAAAAAAAAAAAAAAAAAAAA==' },
    createdAt: '2026-01-01T00:00:00.000Z',
  }
  return json({ content: btoa(JSON.stringify(header)), sha: 'sha-vault' })
}

describe('cached session', () => {
  it('keeps working from the cache once the network is gone', async () => {
    const area = new MemoryCacheArea()
    let online = true
    stubFetch((url) => {
      if (!online) throw readTimeout()
      if (url.includes('/contents/vault.json')) return vaultFile()
      return json([])
    })

    const session = new GitHubVaultSession({
      owner: 'me',
      repo: 'flomo-data',
      token: 'ghp_x',
      cache: area,
    })

    await session.refresh()
    assert.equal(session.getSnapshot().status, 'locked', 'a vault exists upstream')
    assert.equal(session.getSnapshot().offline, false)
    assert.ok(area.size > 0, 'the read populated the cache')

    online = false
    await session.refresh()
    assert.equal(session.getSnapshot().status, 'locked', 'the cached header still answers')
    assert.equal(session.getSnapshot().offline, true, 'and the session says it is offline')
  })

  it('reports an error, not a stale success, when nothing was ever cached', async () => {
    stubFetch(() => {
      throw readTimeout()
    })

    const session = new GitHubVaultSession({
      owner: 'me',
      repo: 'flomo-data',
      token: 'ghp_x',
      cache: new MemoryCacheArea(),
    })

    await session.refresh()
    assert.equal(session.getSnapshot().status, 'error')
    assert.equal(session.getSnapshot().offline, false)
  })

  it('drops the cache when the device is disconnected', async () => {
    const area = new MemoryCacheArea()
    let online = true
    stubFetch((url) => {
      if (!online) throw readTimeout()
      if (url.includes('/contents/vault.json')) return vaultFile()
      return json([])
    })

    const session = new GitHubVaultSession({
      owner: 'me',
      repo: 'flomo-data',
      token: 'ghp_x',
      cache: area,
    })

    await session.refresh()
    assert.ok(area.size > 0)

    session.clearCache()
    assert.equal(area.size, 0, 'nothing of this repository is left behind')

    online = false
    await session.refresh()
    assert.equal(session.getSnapshot().status, 'error', 'with no cache, offline is a real failure')
  })

  it('runs online-only when no cache is supplied', async () => {
    let offline = false
    stubFetch((url) => {
      if (offline) throw readTimeout()
      if (url.includes('/contents/vault.json')) return vaultFile()
      return json([])
    })

    const session = new GitHubVaultSession({
      owner: 'me',
      repo: 'flomo-data',
      token: 'ghp_x',
    })

    await session.refresh()
    assert.equal(session.getSnapshot().status, 'locked')

    offline = true
    await session.refresh()
    assert.equal(session.getSnapshot().status, 'error')
    assert.equal(session.getSnapshot().offline, false, 'there is no offline mode to report')
  })
})

/**
 * An in-memory stand-in for the GitHub Contents API.
 *
 * Deliberately not a stub of `GitHubContentsStore`: the session builds its own,
 * so replacing the layer below would skip the code under test. This speaks the
 * wire protocol instead, base64 and sha and all.
 */
class FakeGitHub {
  /** Path to the base64 payload, exactly as the API would hold it. */
  readonly files = new Map<string, string>()
  /** Paths written, in order, so a test can count them. */
  readonly writes: string[] = []
  readonly reads: string[] = []
  readonly notModified: string[] = []
  offline = false
  pause?: Promise<void>
  afterList?: () => Promise<void>
  /** When true, every write answers 500. */
  failWrites = false
  /** When true, every request answers 401, the way GitHub rejects a dead token. */
  failAuth = false

  private readonly shas = new Map<string, string>()

  /** A `fetch` bound to this server. */
  readonly fetch = async (input: unknown, init?: RequestInit): Promise<Response> => {
    if (this.pause) await this.pause
    if (this.offline) throw (init?.method ?? 'GET') === 'GET' ? readTimeout() : new TypeError('fetch failed')
    if (this.failAuth) {
      return new Response(JSON.stringify({ message: 'Bad credentials' }), {
        status: 401,
        headers: { 'content-type': 'application/json' },
      })
    }
    const url = new URL(String(input))
    const match = /\/contents\/(.+)$/.exec(url.pathname)
    if (match === null) return new Response('not found', { status: 404 })
    const path = decodeURIComponent(match[1] ?? '')
    const method = (init?.method ?? 'GET').toUpperCase()

    if (method === 'GET') {
      this.reads.push(path)
      const content = this.files.get(path)
      if (content !== undefined) {
        const sha = this.shas.get(path) ?? 'sha-0'
        const etag = `"revision-${sha}"`
        if (new Headers(init?.headers).get('if-none-match') === etag) {
          this.notModified.push(path)
          return new Response(null, { status: 304 })
        }
        const response = json({ content, sha, path })
        response.headers.set('etag', etag)
        return response
      }
      // A directory answers with an array of entries, which is how the vault finds
      // its monthly shards. Without this a reopened vault loads zero memos — and
      // the test that caught it was about something else entirely.
      const prefix = `${path}/`
      const children = [...this.files.keys()].filter(
        (key) => key.startsWith(prefix) && !key.slice(prefix.length).includes('/'),
      )
      if (children.length > 0) {
        const listing = json(
          children.map((child) => ({
            type: 'file',
            name: child.slice(prefix.length),
            path: child,
            sha: this.shas.get(child) ?? 'sha-0',
          })),
        )
        await this.afterList?.()
        return listing
      }
      return new Response('not found', { status: 404 })
    }

    if (method === 'PUT') {
      if (this.failWrites) return new Response('boom', { status: 500 })
      const body = JSON.parse(String(init?.body)) as { content: string; sha?: string }
      const current = this.shas.get(path)
      // Optimistic concurrency, so a lost update is reported the way GitHub
      // reports it rather than silently overwriting.
      if (body.sha !== undefined && current !== undefined && body.sha !== current) {
        return new Response('conflict', { status: 409 })
      }
      this.writes.push(path)
      this.files.set(path, body.content)
      const sha = `sha-${this.writes.length}`
      this.shas.set(path, sha)
      return json({ content: { sha, path } })
    }

    if (method === 'DELETE') {
      const body = JSON.parse(String(init?.body)) as { sha?: string }
      const current = this.shas.get(path)
      if (body.sha !== undefined && current !== undefined && body.sha !== current) {
        return new Response('conflict', { status: 409 })
      }
      this.files.delete(path)
      this.shas.delete(path)
      this.writes.push(`DELETE ${path}`)
      return json({ commit: { message: 'deleted' } })
    }

    return new Response('method not allowed', { status: 405 })
  }
}

/**
 * Create a vault through a session, against a fake API.
 * @param autoSaveMs - the debounce window to use.
 * @returns the fake API and the unlocked session.
 */
async function unlockedSession(
  autoSaveMs = 60_000,
  cache?: MemoryCacheArea,
): Promise<{ api: FakeGitHub; session: GitHubVaultSession }> {
  const api = new FakeGitHub()
  globalThis.fetch = api.fetch as unknown as typeof fetch

  const session = new GitHubVaultSession({
    owner: 'me',
    repo: 'flomo-data',
    token: 'ghp_x',
    autoSaveMs,
    cache,
  })
  liveSessions.push(session)
  await session.create('pw')
  assert.equal(session.getSnapshot().status, 'unlocked', 'the fixture must actually unlock')
  return { api, session }
}

/** Wait for a debounce window to elapse. */
const settle = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

describe('private COS attachments', () => {
  const config = { bucket: 'flomo-1234567890', region: 'ap-guangzhou', prefix: 'flomo', secretId: 'TESTID', secretKey: 'fixture-secret' }
  const image = new TextEncoder().encode('fixture-private-picture')
  const writer = () => {
    const files = new Map<string, Uint8Array>()
    return { files, signal: new AbortController().signal, progress() {},
      write(path: string, bytes: Uint8Array) { files.set(path, bytes) } }
  }
  const noop = () => {}

  async function setup() {
    const area = new MemoryCacheArea()
    const { api, session } = await unlockedSession(60_000, area)
    const objects = new Map<string, Uint8Array>()
    const state = { corrupt: false, anonymous: false, offline: false }
    globalThis.fetch = async (input, init) => {
      const url = new URL(String(input))
      if (!url.host.endsWith('.myqcloud.com')) return api.fetch(input, init)
      if (state.offline) throw new TypeError('fetch failed')
      if (!new Headers(init?.headers).has('authorization')) return new Response(null, { status: state.anonymous ? 200 : 403 })
      if (init?.method === 'PUT') {
        objects.set(url.href, new Uint8Array(init.body as Uint8Array))
        return new Response()
      }
      if (state.corrupt && url.href.endsWith('.jpg')) return new Response('truncated')
      const bytes = objects.get(url.href)
      return bytes ? new Response(new Uint8Array(bytes)) : new Response(null, { status: 404 })
    }
    return { api, session, area, state, objects }
  }

  it('encrypts local settings, restores on unlock, pauses uploads and preserves the working bucket on failed changes', async () => {
    const { api, session, area, objects, state } = await setup()
    state.anonymous = true
    await assert.rejects(session.configureCos(config), /公开/)
    assert.equal(Boolean(session.cosLocation), false)
    state.anonymous = false
    await session.configureCos(config)
    const ref = await session.addImage(image, 'image/jpeg')
    assert.match(ref, /^r2\//)
    session.add('![photo](' + ref + ')')
    await session.save()
    const payload = [...objects.entries()].find(([url]) => url.endsWith('.jpg'))![1]
    assert.ok(JSON.parse(new TextDecoder().decode(payload)).ct)
    assert.equal(api.writes.some(path => path.startsWith('media/')), false)
    for (const text of [...area.keys().map(key => area.getItem(key)!), ...[...api.files.values()].map(atob),
      JSON.stringify(session.getSnapshot()), new TextDecoder().decode(payload)]) {
      assert.doesNotMatch(text, /fixture-secret|fixture-private-picture|TESTID/)
    }
    assert.ok(area.keys().some(key => key.endsWith('pref:cos-v1')))
    await session.lock()
    assert.equal(Boolean(session.cosLocation), false)
    await session.unlock('pw')
    assert.deepEqual(session.cosLocation, { bucket: config.bucket, region: config.region, prefix: 'flomo/', upload: true })
    await assert.rejects(session.configureCos({ ...config, prefix: 'other' }), /原桶/)
    assert.equal(session.cosLocation?.prefix, 'flomo/')
    await session.configureCos('pause')
    assert.equal(session.cosLocation?.upload, false)
    const repoRef = await session.addImage(image, 'image/jpeg')
    assert.doesNotMatch(repoRef, /^r2\//)
    assert.deepEqual((await session.readImage(ref)).bytes, image)
    await session.configureCos('resume')
    assert.equal(session.cosLocation?.upload, true)
    await session.configureCos(null)
    assert.equal(Boolean(session.cosLocation), false)
    assert.ok(!area.keys().some(key => key.endsWith('pref:cos-v1')))
    assert.equal(objects.size, 3)
  })

  it('requires local encrypted storage and leaves routing unchanged if the write fails', async () => {
    const { session, area } = await setup()
    area.setItem = () => { throw Error('quota') }
    await assert.rejects(session.configureCos(config), /加密配置/)
    assert.equal(Boolean(session.cosLocation), false)
    assert.doesNotMatch(await session.addImage(image, 'image/jpeg'), /^r2\//)
  })

  it('backs up first, preserves all originals on a failed read and reuses the same targets on retry', async () => {
    const { api, session, state, objects } = await setup()
    const refs = await Promise.all([session.addImage(image, 'image/png'), session.addImage(image, 'image/jpeg')])
    const memo = session.add('![](' + refs[0] + ')', [refs[1]!])
    await session.save()
    await session.configureCos(config)
    assert.equal(session.repositoryImageCount(), 2)
    const backup = writer()
    const transfer = await session.prepareMediaMigration(backup)
    assert.ok(backup.files.has('vault.json'))
    for (const ref of refs) assert.ok(backup.files.has('media/' + ref))
    assert.equal(objects.size, 1)
    state.corrupt = true
    assert.deepEqual(await transfer(true, noop), { migrated: 0, failed: 2, removed: 0 })
    assert.deepEqual(session.getSnapshot().memos[0], memo)
    await assert.rejects(transfer(true, noop), /重新备份/)
    const keys = [...objects.keys()]
    state.corrupt = false
    assert.deepEqual(await (await session.prepareMediaMigration(writer()))(false, noop), { migrated: 2, failed: 0, removed: 0 })
    assert.equal(session.repositoryImageCount(), 0)
    assert.deepEqual([...objects.keys()], keys)
    assert.ok(refs.every(ref => api.files.has('media/' + ref)))
    const migrated = session.getSnapshot().memos[0]!
    assert.match(migrated.content, /r2\/.*\/m-[a-f0-9]{64}\.jpg/)
    assert.deepEqual((await session.readImage(migrated.images![0]!)).bytes, image)
    const stats = await session.mediaStats()
    assert.ok(stats.externalBytes > 0)
    assert.equal(stats.externalBytes, stats.storedBytes)
  })

  it('rejects changes after backup and only removes repository bytes after a confirmed sync', async () => {
    const { api, session } = await setup()
    const ref = await session.addImage(image, 'image/png')
    session.add('![](' + ref + ')')
    await session.save()
    await session.configureCos(config)
    const transfer = await session.prepareMediaMigration(writer())
    session.add('later')
    await session.save()
    await assert.rejects(transfer(true, noop), /重新备份/)
    assert.ok(api.files.has('media/' + ref))
    assert.deepEqual(await (await session.prepareMediaMigration(writer()))(true, noop), { migrated: 1, failed: 0, removed: 1 })
    assert.equal(api.files.has('media/' + ref), false)
    assert.equal(api.writes.at(-1), 'DELETE media/' + ref)
  })

  it('detects a new repository image revision even when the memo text has not changed', async () => {
    const { api, session, objects } = await setup()
    const ref = await session.addImage(image, 'image/png')
    session.add('![](' + ref + ')')
    await session.save()
    await session.configureCos(config)
    const transfer = await session.prepareMediaMigration(writer())
    const path = 'media/' + ref
    const replacement = await session.addImage(image, 'image/jpeg')
    const payload = [...objects].find(([name]) => name.endsWith(replacement.slice(3)))![1]
    await api.fetch('https://api.github.com/repos/me/flomo-data/contents/' + path,
      { method: 'PUT', body: JSON.stringify({ content: Buffer.from(payload).toString('base64') }) })
    assert.deepEqual(await transfer(true, noop), { migrated: 0, removed: 0, failed: 1 })
    assert.ok(api.files.has(path))
    assert.equal(session.repositoryImageCount(), 1)
  })

  it('never deletes a repository image when saving the updated note fails', async () => {
    const { api, session } = await setup()
    const ref = await session.addImage(image, 'image/png')
    session.add('![](' + ref + ')')
    await session.save()
    await session.configureCos(config)
    const transfer = await session.prepareMediaMigration(writer())
    api.failWrites = true
    await assert.rejects(transfer(true, noop))
    assert.ok(api.files.has('media/' + ref))
    assert.ok(!api.writes.some(path => path.startsWith('DELETE')))
  })
})

describe('editing through the session', () => {
  it('retains unrelated snapshot arrays and skips notifications for a no-op', async () => {
    const { session } = await unlockedSession()
    const memo = session.add('初稿 #读书')
    session.addTag('旅行')
    session.addTodo('提醒')
    await session.save()
    const saved = session.getSnapshot()
    let notifications = 0
    session.subscribe(() => { notifications++ })
    session.addTag('读书')
    session.toggleTodo(saved.todos[0]!.id, false)
    await session.save()
    assert.equal(session.getSnapshot(), saved)
    assert.equal(notifications, 0)
    session.edit(memo.id, '正文改动 #读书')
    const edited = session.getSnapshot()
    assert.notEqual(edited.memos, saved.memos)
    assert.equal(edited.tags, saved.tags)
    assert.equal(edited.todos, saved.todos)
    assert.equal(edited.todoTrash, saved.todoTrash)
    assert.equal(edited.trashed, saved.trashed)
    session.toggleTodo(edited.todos[0]!.id)
    const done = session.getSnapshot()
    assert.notEqual(done.todos, edited.todos)
    assert.equal(done.memos, edited.memos)
    assert.equal(done.tags, edited.tags)
    assert.equal(done.pendingMemoIds, edited.pendingMemoIds)
    session.edit(memo.id, '调整分类 #旅行')
    assert.deepEqual(session.getSnapshot().tags, [{ tag: '旅行', count: 1 }])
    session.edit(memo.id, '无标签')
    assert.deepEqual(session.getSnapshot().tags, [{ tag: '旅行', count: 0 }])
  })

  it('restores encrypted local bookmarks once and rejects a different vault', async () => {
    const { session, api } = await unlockedSession(60_000, new MemoryCacheArea())
    const star = { day: '2026-12-25', at: 2, token: 'abc', title: '书签正文' }
    assert.ok(await session.drafts.savePreference('node-stars', [star]))
    const before = api.writes.length
    let data = ''
    await session.backup({
      signal: new AbortController().signal, progress: () => {},
      write(path, bytes) { if (path === 'diary-bookmarks.json') data = new TextDecoder().decode(bytes) },
    })
    assert.equal(api.writes.length, before)
    assert.ok(data && !data.includes(star.title))
    await session.drafts.savePreference('node-stars', [])
    assert.equal(await session.importBookmarks(data), 1)
    assert.equal(await session.importBookmarks(data), 0)
    assert.deepEqual(session.drafts.preference('node-stars', []), [star])
    const other = await unlockedSession(60_000, new MemoryCacheArea())
    await assert.rejects(other.session.importBookmarks(data))
    assert.deepEqual(other.session.drafts.preference('node-stars', []), [])
  })

  it('retains failed diary drafts until retry succeeds and keeps unrelated drafts', async () => {
    const { session, api } = await unlockedSession()
    const memo = session.add('第一版')
    const { drafts } = session
    await drafts.put('diary:day', { value: memo.content, base: '' })
    drafts.submitted('diary:day', memo.id, memo.content)
    api.failWrites = true
    await session.save()
    assert.ok(session.getSnapshot().error)
    assert.equal(drafts.get('diary:day')?.value, memo.content)
    await drafts.put('capture', { value: '新草稿', base: '' })
    api.failWrites = false
    await session.save()
    assert.equal(drafts.get('diary:day'), undefined)
    assert.equal(drafts.get('capture')?.value, '新草稿')
  })

  it('adds a memo, updates the view, and does not write immediately', async () => {
    const { api, session } = await unlockedSession()
    const before = api.writes.length

    const memo = session.add('新想法 #测试')
    assert.equal(memo.content, '新想法 #测试')
    assert.deepEqual(memo.tags, ['测试'], 'tags are parsed on the way in')

    const snapshot = session.getSnapshot()
    assert.equal(snapshot.memos.length, 1)
    assert.deepEqual(snapshot.tags, [{ tag: '测试', count: 1 }])
    // Optimistic: the edit is visible at once, the write waits out the debounce.
    assert.equal(api.writes.length, before, 'nothing may be written before the debounce')

    session.dispose()
  })

  it('coalesces a burst of edits into one write', async () => {
    const { api, session } = await unlockedSession(30)
    const before = api.writes.length

    session.add('一')
    session.add('二')
    session.add('三')
    await settle(120)

    assert.equal(session.getSnapshot().memos.length, 3)
    // One shard write, not three: the timer is replaced, not stacked.
    assert.equal(api.writes.length - before, 1, 'a burst must collapse into one write')
    session.dispose()
  })

  it('edits, pins and removes', async () => {
    const { session } = await unlockedSession()
    const memo = session.add('原文')

    session.edit(memo.id, '改过')
    assert.equal(session.getSnapshot().memos[0]?.content, '改过')

    session.pin(memo.id, true)
    assert.equal(session.getSnapshot().memos[0]?.pinned, true)
    session.pin(memo.id, false)
    // Unpinning drops the field rather than storing `false`: `pinned` is optional,
    // and an absent flag is what keeps a serialized memo small. The behaviour to
    // pin is that it reads as not pinned, not that it equals false.
    assert.ok(!session.getSnapshot().memos[0]?.pinned, 'unpinning must stick')

    session.remove(memo.id)
    assert.deepEqual(session.getSnapshot().memos, [])
    session.dispose()
  })

  it('refuses to mutate while locked', () => {
    stubFetch(() => new Response('not found', { status: 404 }))
    const session = new GitHubVaultSession({ owner: 'me', repo: 'r', token: 't' })
    liveSessions.push(session)

    // A silent no-op here would look like a successful capture that vanished.
    assert.throws(() => session.add('x'), /尚未解锁/)
    assert.throws(() => session.edit('id', 'x'), /尚未解锁/)
    assert.throws(() => session.remove('id'), /尚未解锁/)
    assert.throws(() => session.pin('id'), /尚未解锁/)
  })

  it('does nothing when there is nothing to save', async () => {
    const { api, session } = await unlockedSession()
    const before = api.writes.length

    await session.save()

    assert.equal(api.writes.length, before, 'a clean vault must not be rewritten')
    assert.equal(session.getSnapshot().saving, false)
    session.dispose()
  })

  it('stamps the save time on success', async () => {
    const { session } = await unlockedSession()
    session.add('一条')
    assert.equal(session.getSnapshot().lastSavedAt, null)

    await session.save()

    const snapshot = session.getSnapshot()
    assert.equal(snapshot.saving, false)
    assert.equal(snapshot.error, null)
    assert.ok(snapshot.lastSavedAt, 'the UI shows when it last saved')
    session.dispose()
  })

  it('surfaces a failed save without losing the edit', async () => {
    const { api, session } = await unlockedSession()
    session.add('一条')
    api.failWrites = true

    await session.save()

    const snapshot = session.getSnapshot()
    assert.equal(snapshot.saving, false)
    assert.match(snapshot.error ?? '', /保存失败/)
    // The edit is still on screen and still pending, so a retry can succeed.
    assert.equal(snapshot.memos.length, 1)

    api.failWrites = false
    await session.save()
    assert.equal(session.getSnapshot().error, null, 'a retry clears the banner')
    session.dispose()
  })

  it('points at the token, not the network, when GitHub answers 401', async () => {
    const { api, session } = await unlockedSession()
    session.add('一条')
    api.failAuth = true

    await session.save()

    const snapshot = session.getSnapshot()
    assert.equal(snapshot.saving, false)
    assert.equal(
      snapshot.authFailed,
      true,
      'an expired token is the one failure a retry cannot fix, so the UI must say so',
    )
    assert.match(snapshot.error ?? '', /令牌/)
    assert.equal(snapshot.memos.length, 1, 'the edit is still pending, exactly as with any failure')

    api.failAuth = false
    await session.save()
    assert.equal(session.getSnapshot().authFailed, false, 'a success clears the flag')
    assert.equal(session.getSnapshot().error, null)
    session.dispose()
  })

  it('keeps the ordinary retry banner for failures that are not about auth', async () => {
    const { api, session } = await unlockedSession()
    session.add('一条')
    api.failWrites = true

    await session.save()

    // A 500 is transient; the generic banner with its retry button is the right
    // answer, so only a 401 may raise the flag.
    assert.equal(session.getSnapshot().authFailed, false)
    assert.match(session.getSnapshot().error ?? '', /保存失败/)
    session.dispose()
  })

  it('cancels a pending save on dispose', async () => {
    const { api, session } = await unlockedSession(30)
    const before = api.writes.length

    session.add('一条')
    session.dispose()
    await settle(120)

    // A timer left armed would write after the component is gone, and notify
    // listeners that no longer exist.
    assert.equal(api.writes.length, before, 'dispose must disarm the debounce')
  })

  it('saves an import eagerly rather than waiting out the debounce', async () => {
    const { api, session } = await unlockedSession(60_000)
    const before = api.writes.length

    const payload = JSON.stringify({
      memos: [
        {
          id: 'imported',
          content: '导入的一条 #导入',
          tags: ['导入'],
          createdAt: '2026-01-02T03:04:05.000Z',
          updatedAt: '2026-01-02T03:04:05.000Z',
          pinned: false,
        },
      ],
    })
    const message = await session.importJson(payload)

    assert.match(message, /1/)
    assert.equal(session.getSnapshot().memos.length, 1)
    // The user just handed us a file; waiting 60s to persist it would be wrong.
    assert.ok(api.writes.length > before, 'an import must be persisted before it returns')
    session.dispose()
  })

  it('reports an unreadable import instead of throwing', async () => {
    const { session } = await unlockedSession()
    await assert.rejects(() => session.importJson('not json'))
    session.dispose()
  })
})

describe('locking, unlocking and subscriptions', () => {
  it('names the repository it is connected to', async () => {
    const { session } = await unlockedSession()
    assert.equal(session.slug, 'me/flomo-data')
    session.dispose()
  })

  it('notifies subscribers until they unsubscribe', async () => {
    const { session } = await unlockedSession()
    let calls = 0
    const unsubscribe = session.subscribe(() => {
      calls += 1
    })

    session.add('一条')
    assert.ok(calls > 0, 'a mutation must notify')

    const seen = calls
    unsubscribe()
    session.add('又一条')
    assert.equal(calls, seen, 'an unsubscribed listener must stop hearing about it')
    session.dispose()
  })

  it('does not create over an existing vault, and says which form to use', async () => {
    const { api, session } = await unlockedSession()
    session.dispose()

    // A second session over the same repository, as another device would be.
    const second = new GitHubVaultSession({
      owner: 'me',
      repo: 'flomo-data',
      token: 'ghp_x',
      autoSaveMs: 60_000,
    })
    liveSessions.push(second)
    await second.refresh()
    assert.equal(second.getSnapshot().status, 'locked', 'the vault is visible upstream')

    // Force the create form, as a stale probe would.
    const third = new GitHubVaultSession({
      owner: 'me',
      repo: 'flomo-data',
      token: 'ghp_x',
      autoSaveMs: 60_000,
    })
    liveSessions.push(third)
    await third.create('pw')

    // The state must end up describing reality. The create form is chosen from
    // `status === 'empty'`, and the gate only offers a way to the unlock form when
    // it believes a vault exists — so leaving this as 'empty' strands the user on a
    // form whose own error message tells them to use the other one.
    assert.equal(third.getSnapshot().status, 'locked', 'a failed create must re-probe')
    assert.match(third.getSnapshot().error ?? '', /已存在/)
    assert.ok(api.files.has('vault.json'))
  })

  it('unlocks with the right password and loads the notes', async () => {
    const { session } = await unlockedSession()
    session.add('要读回来的一条')
    await session.save()
    session.dispose()

    const reopened = new GitHubVaultSession({
      owner: 'me',
      repo: 'flomo-data',
      token: 'ghp_x',
      autoSaveMs: 60_000,
    })
    liveSessions.push(reopened)
    await reopened.refresh()
    assert.equal(reopened.getSnapshot().status, 'locked')

    await reopened.unlock('pw')

    assert.equal(reopened.getSnapshot().status, 'unlocked')
    assert.equal(reopened.getSnapshot().error, null)
    assert.equal(reopened.getSnapshot().memos.length, 1)
    assert.equal(reopened.getSnapshot().memos[0]?.content, '要读回来的一条')
  })

  it('stays locked and says so when the password is wrong', async () => {
    const { session } = await unlockedSession()
    session.dispose()

    const reopened = new GitHubVaultSession({
      owner: 'me',
      repo: 'flomo-data',
      token: 'ghp_x',
      autoSaveMs: 60_000,
    })
    liveSessions.push(reopened)

    await reopened.unlock('not the password')

    assert.equal(reopened.getSnapshot().status, 'locked', 'a wrong password is not an error state')
    assert.equal(reopened.getSnapshot().error, '密码不正确。')
    assert.deepEqual(reopened.getSnapshot().memos, [], 'and nothing was decrypted')
  })

  it('unlocks with the recovery code when the password is gone', async () => {
    const { session } = await unlockedSession()
    const code = session.getSnapshot().recoveryCode
    assert.ok(code, 'creating a vault must produce a recovery code')
    session.dispose()

    const reopened = new GitHubVaultSession({
      owner: 'me',
      repo: 'flomo-data',
      token: 'ghp_x',
      autoSaveMs: 60_000,
    })
    liveSessions.push(reopened)

    await reopened.unlockWithRecovery(code)

    assert.equal(reopened.getSnapshot().status, 'unlocked')
    assert.equal(reopened.getSnapshot().error, null)
  })

  it('reports a recovery code that does not match this vault', async () => {
    const { session } = await unlockedSession()
    session.dispose()

    const reopened = new GitHubVaultSession({
      owner: 'me',
      repo: 'flomo-data',
      token: 'ghp_x',
      autoSaveMs: 60_000,
    })
    liveSessions.push(reopened)

    // A different vault's code is a valid code; it simply does not open this one.
    const other = new MemoryStore()
    const { recoveryCode } = await FlomoVault.create(other, 'other')
    await reopened.unlockWithRecovery(recoveryCode)

    assert.equal(reopened.getSnapshot().status, 'locked')
    assert.equal(reopened.getSnapshot().error, '恢复码与该保险库不匹配。')
  })

  it('clears the recovery code once it has been acknowledged', async () => {
    const { session } = await unlockedSession()
    assert.ok(session.getSnapshot().recoveryCode, 'shown once, right after creation')

    session.dismissRecovery()

    // It is shown once and never stored, so acknowledging it must remove it from the
    // read model rather than leave it on screen.
    assert.equal(session.getSnapshot().recoveryCode, null)
    session.dispose()
  })
})

describe('incremental loading', () => {
  function reader(cache: MemoryCacheArea, branch?: string) {
    const session = new GitHubVaultSession({
      owner: 'me', repo: 'flomo-data', token: 'demo', autoSaveMs: 60_000, cache, branch,
    })
    liveSessions.push(session)
    return session
  }

  it('revalidates unchanged files across warm starts and checks other tabs against the visible vault', async () => {
    const cache = new MemoryCacheArea()
    const { session, api } = await unlockedSession()
    const memo = session.add('正文')
    session.addTodo('待办')
    session.addTag('手工标签')
    await session.save()
    const first = reader(cache)
    await first.unlock('pw')
    first.dispose()
    const second = reader(cache)
    await second.refresh()
    api.reads.length = 0
    await second.unlock('pw')
    assert.deepEqual(api.reads, ['vault.json', 'data', 'todo.json', 'tags.json'])
    assert.deepEqual(api.notModified, ['todo.json', 'tags.json'])
    const before = second.getSnapshot()
    await second.drafts.put('memo:' + memo.id, { value: '草稿', base: memo.content })
    const other = reader(cache)
    await other.unlock('pw')
    other.addTodo('其他标签页')
    await other.save()
    api.notModified.length = 0
    await second.checkSync(true)
    assert.deepEqual(api.notModified, ['tags.json'])
    const after = second.getSnapshot()
    assert.equal(after.todos[0]?.content, '其他标签页')
    assert.equal(after.tags, before.tags)
    assert.equal(after.memos, before.memos)
    assert.equal(second.drafts.get('memo:' + memo.id)?.value, '草稿')
    api.files.delete('tags.json')
    api.notModified.length = 0
    await second.checkSync(true)
    assert.deepEqual(api.notModified, ['todo.json'])
    assert.deepEqual(second.getSnapshot().tags, [])
    assert.equal(second.getSnapshot().todos, after.todos)
  })

  it('coalesces other tabs’ saves during a stale directory read without losing a draft', async () => {
    const { session: writer, api } = await unlockedSession()
    const memo = writer.add('第一版')
    await writer.save()
    const client = reader(new MemoryCacheArea())
    await client.unlock('pw')
    await client.drafts.put('memo:' + memo.id, { value: '本地草稿', base: memo.content })
    api.reads.length = 0
    api.afterList = async () => {
      api.afterList = undefined
      writer.edit(memo.id, '第二版')
      await writer.save()
      client.drafts.onRemoteSave?.()
      writer.edit(memo.id, '第三版')
      await writer.save()
      client.drafts.onRemoteSave?.()
      client.drafts.onRemoteSave?.()
    }
    await client.checkSync(true)
    assert.equal(api.reads.filter(path => path === 'data').length, 2)
    assert.equal(client.getSnapshot().memos[0]?.content, '第三版')
    assert.equal(client.drafts.get('memo:' + memo.id)?.value, '本地草稿')
    assert.equal(client.getSnapshot().syncing, false)
  })

  it('coalesces notifications during a write and checks once after it finishes', async () => {
    const { session, api } = await unlockedSession(60_000, new MemoryCacheArea())
    session.add('保存时收到通知')
    api.reads.length = 0
    let release!: () => void
    api.pause = new Promise(resolve => { release = resolve })
    const saving = session.save()
    assert.equal(session.getSnapshot().saving, true)
    session.drafts.onRemoteSave?.()
    session.drafts.onRemoteSave?.()
    assert.equal(api.reads.includes('data'), false)
    release()
    await saving
    assert.equal(api.reads.filter(path => path === 'data').length, 1)
    assert.equal(session.getSnapshot().saving, false)
    assert.equal(session.getSnapshot().memos[0]?.content, '保存时收到通知')
  })

  it('ignores focus during a check and discards queued checks on failure or lock', async () => {
    const { session, api } = await unlockedSession(60_000, new MemoryCacheArea())
    session.add('已保存')
    await session.save()
    for (const action of ['focus', 'failure', 'lock']) {
      api.reads.length = 0
      api.afterList = async () => {
        api.afterList = undefined
        if (action === 'focus') return session.checkSync()
        session.drafts.onRemoteSave?.()
        if (action === 'lock') await session.lock()
        else throw readTimeout()
      }
      await session.checkSync(true)
      assert.equal(api.reads.filter(path => path === 'data').length, 1, action)
      if (action === 'failure') assert.ok(session.getSnapshot().retryAt)
    }
    assert.equal(session.getSnapshot().status, 'locked')
    assert.equal(session.getSnapshot().memos.length, 0)
  })

  it('updates from a shared warm cache even if another tab already fetched the new SHA', async () => {
    const cache = new MemoryCacheArea()
    const { session, api } = await unlockedSession(60_000, cache)
    const memo = session.add('初稿 #读书')
    await session.save()
    const writer = reader(cache)
    await writer.unlock('pw')
    writer.edit(memo.id, '第二稿 #旅行')
    await writer.save()
    assert.equal(session.getSnapshot().memos[0]?.content, '初稿 #读书')
    api.reads.length = 0
    await session.checkSync(true)
    assert.equal(session.getSnapshot().memos[0]?.content, '第二稿 #旅行')
    assert.deepEqual(session.getSnapshot().tags, [{ tag: '旅行', count: 1 }])
    assert.deepEqual(api.reads, ['vault.json', 'data', 'todo.json', 'tags.json'])
    const before = session.getSnapshot().memos
    await session.checkSync()
    assert.equal(api.reads.length, 4, 'focus immediately after sync is free')
    await session.checkSync(true)
    assert.equal(before, session.getSnapshot().memos, 'no rerender of the feed for unchanged content')
  })

  it('backs off repeated offline checks, allows immediate recovery and resets after success', async t => {
    const { session, api } = await unlockedSession(60_000, new MemoryCacheArea())
    t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
    api.offline = true
    await session.checkSync(true)
    for (const delay of [30, 60, 120, 240, 300, 300]) {
      const failed = session.getSnapshot()
      assert.equal(failed.retryAt, Date.now() + delay * 1_000)
      t.mock.timers.tick(delay * 1_000 - 1)
      await session.checkSync()
      assert.equal(session.getSnapshot(), failed, 'focus does not notify or retry early')
      t.mock.timers.tick(1)
      await session.checkSync()
      assert.notEqual(session.getSnapshot(), failed)
    }
    api.offline = false
    await session.checkSync(true)
    assert.equal(session.getSnapshot().retryAt, undefined)
    assert.equal(session.getSnapshot().offline, false)
    api.offline = true
    await session.checkSync(true)
    assert.equal(session.getSnapshot().retryAt, Date.now() + 30_000)
  })

  it('keeps increasing the delay when reading succeeds but the pending write keeps failing', async t => {
    const { session, api } = await unlockedSession(60_000, new MemoryCacheArea())
    t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
    session.add('待重试')
    api.failWrites = true
    await session.save()
    for (const delay of [30, 60]) {
      assert.equal(session.getSnapshot().retryAt, Date.now() + delay * 1_000)
      t.mock.timers.tick(delay * 1_000)
      await session.checkSync()
    }
    assert.equal(session.getSnapshot().pendingSync, true)
    assert.equal(session.getSnapshot().retryAt, Date.now() + 120_000)
    api.failWrites = false
    await session.checkSync(true)
    assert.equal(session.getSnapshot().pendingSync, false)
    assert.equal(session.getSnapshot().retryAt, undefined)
  })

  it('restores grouped months offline and only transfers the edited group across devices', async () => {
    const cache = new MemoryCacheArea()
    const { session, api } = await unlockedSession(60_000, cache)
    const text = '长文'.repeat(33_000)
    const one = session.add('甲' + text)
    const two = session.add('乙' + text)
    await session.save()
    const second = reader(new MemoryCacheArea())
    await second.refresh()
    await second.unlock('pw')
    const offline = reader(cache)
    api.offline = true
    await offline.refresh()
    await offline.unlock('pw')
    assert.equal(offline.getSnapshot().memos.length, 2)
    offline.edit(one.id, '改' + text)
    assert.deepEqual(offline.getSnapshot().pendingMemoIds, [one.id])
    api.offline = false
    const start = api.writes.length
    await offline.retrySync()
    assert.deepEqual(offline.getSnapshot().pendingMemoIds, [])
    assert.equal(api.writes.slice(start).filter(p => p.startsWith('data/parts/')).length, 1)
    api.reads.length = 0
    await second.checkSync(true)
    assert.equal(api.reads.filter(p => p.startsWith('data/parts/')).length, 1)
    assert.equal(second.getSnapshot().memos.find(m => m.id === one.id)?.content.charAt(0), '改')
    assert.equal(second.getSnapshot().memos.find(m => m.id === two.id)?.content.charAt(0), '乙')
  })

  it('opens a large split month from the local cache offline and updates it online', async () => {
    const cache = new MemoryCacheArea()
    const { session, api } = await unlockedSession(60_000, cache)
    const text = '测试'.repeat(135_000)
    const memo = session.add(text)
    await session.save()
    assert.equal(session.getSnapshot().pendingSync, false)
    assert.ok(api.writes.some(path => path.startsWith('data/parts/')))
    const other = reader(cache)
    api.offline = true
    await other.refresh()
    await other.unlock('pw')
    assert.equal(other.getSnapshot().memos[0]?.content.length, text.length)
    other.edit(memo.id, '缩短内容')
    api.offline = false
    await other.retrySync()
    assert.equal(other.getSnapshot().pendingSync, false)
    assert.ok(api.writes.some(path => path.startsWith('DELETE data/parts/')))
    await session.checkSync(true)
    assert.equal(session.getSnapshot().memos[0]?.content, '缩短内容')
  })

  it('batches editor writes until idle, caps continuous input and lets explicit save bypass the delay', async t => {
    const { session, api } = await unlockedSession(60_000, new MemoryCacheArea())
    const memo = session.add('初稿')
    await session.save()
    const before = api.writes.length
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() })
    const input = (text: string) => {
      const slot = 'memo:' + memo.id
      session.drafts.backup(slot, { value: text, base: '初稿' })
      session.drafts.schedule(slot, () => {
        session.edit(memo.id, text)
        session.drafts.submitted(slot, memo.id, text)
        session.queueEditorSave()
      })
    }
    const saved = () => new Promise<void>(done => {
      const off = session.subscribe(() => {
        if (!session.getSnapshot().saving && !session.getSnapshot().pendingSync) { off(); done() }
      })
    })
    for (let i = 0; i < 3; i++) {
      input('段落' + i)
      t.mock.timers.tick(2450)
      assert.equal(session.getSnapshot().memos[0]?.content, '段落' + i)
    }
    t.mock.timers.tick(12549)
    assert.equal(api.writes.length, before)
    const idle = saved()
    t.mock.timers.tick(1)
    await idle
    assert.equal(api.writes.length, before + 1)
    for (let i = 0; i < 60; i++) {
      input('连续' + i)
      t.mock.timers.tick(1000)
    }
    assert.equal(session.getSnapshot().memos[0]?.content, '连续59')
    const capped = saved()
    t.mock.timers.tick(1)
    await capped
    assert.equal(api.writes.length, before + 2)
    input('手动保存')
    session.drafts.flushEditors()
    await session.save()
    assert.equal(api.writes.length, before + 3)
    input('中间版')
    t.mock.timers.tick(3000)
    const latest = saved()
    for (let i = 0; i < 57; i++) {
      input('后续' + i)
      t.mock.timers.tick(1000)
    }
    await latest
    assert.equal(api.writes.length, before + 4)
    assert.equal(session.getSnapshot().memos[0]?.content, '后续56', 'deadline captures input after the brief pause')
    assert.equal(session.getSnapshot().pendingSync, false)
  })

  it('prompts before disconnect even if a draft has no queued cloud write', async () => {
    const cache = new MemoryCacheArea()
    const { session } = await unlockedSession(60_000, cache)
    assert.equal(await session.hasLocalEdits(), false)
    session.drafts.backup('capture', { value: '未发送的记录', base: '' })
    assert.equal(session.getSnapshot().pendingSync, false)
    assert.equal(await session.hasLocalEdits(), true)
    await session.lock()
    assert.equal(session.getSnapshot().status, 'locked')
    assert.equal(await session.hasLocalEdits(), true)
    session.clearCache()
    assert.equal(await session.hasLocalEdits(), false)
    session.dispose()
  })

  it('reads the header once, reuses authenticated months and updates only after a full sync', async () => {
    const cache = new MemoryCacheArea()
    const { session, api } = await unlockedSession()
    const memo = session.add('加密的测试笔记')
    session.addTodo('初始任务')
    await session.save()
    const first = reader(cache)
    api.reads.length = 0
    await first.refresh()
    await first.unlock('pw')
    assert.equal(api.reads.filter(p => p === 'vault.json').length, 1)
    assert.equal(first.getSnapshot().startup?.hits, 0)
    assert.equal(first.getSnapshot().startup?.months, 1)
    assert.ok(!cache.keys().some(key => cache.getItem(key)?.includes('加密的测试笔记')))
    await first.drafts.put('memo:' + memo.id, { value: '本机草稿', base: memo.content })
    first.dispose()

    session.edit(memo.id, '另一台设备更新')
    session.addTag('新建标签')
    await session.save()
    let release!: () => void
    api.pause = new Promise(resolve => { release = resolve })
    const next = reader(cache)
    await next.refresh()
    const preview = new Promise<void>(resolve => {
      const stop = next.subscribe(() => {
        if (next.getSnapshot().status === 'unlocked' && next.getSnapshot().syncing) { stop(); resolve() }
      })
    })
    const opening = next.unlock('pw')
    await preview
    assert.equal(next.getSnapshot().memos[0]?.content, '加密的测试笔记')
    assert.equal(next.getSnapshot().syncing, true)
    next.addTag('本机新建')
    await next.save()
    assert.equal(next.getSnapshot().pendingSync, true)
    assert.ok(next.getSnapshot().tags.some(item => item.tag === '本机新建'))
    release()
    await opening
    assert.equal(next.getSnapshot().memos[0]?.content, '另一台设备更新')
    assert.equal(next.getSnapshot().preview, false)
    assert.deepEqual(next.getSnapshot().tags.map(t => t.tag).sort(), ['新建标签', '本机新建'].sort())
    assert.equal(next.getSnapshot().todos[0]?.content, '初始任务')
    assert.equal(next.drafts.get('memo:' + memo.id)?.value, '本机草稿')
    next.edit(memo.id, '同步后的编辑')
    await next.save()
    assert.equal(next.getSnapshot().error, null)

    const warm = reader(cache)
    api.reads.length = 0
    await warm.refresh()
    await warm.unlock('pw')
    assert.deepEqual(api.reads, ['vault.json', 'data', 'todo.json', 'tags.json'])
    assert.equal(warm.getSnapshot().startup?.hits, 1)
    assert.equal(warm.getSnapshot().memos[0]?.content, '同步后的编辑')
    warm.edit(memo.id, '当前未保存的版本')
    await warm.refresh()
    assert.equal(warm.getSnapshot().memos[0]?.content, '当前未保存的版本')
    assert.equal(cache.keys().some(key => cache.getItem(key)?.includes('本机草稿')), false)
  })

  it('edits a complete copy offline, surfaces auth failures and retries without losing data', async () => {
    const cache = new MemoryCacheArea()
    const { session, api } = await unlockedSession(60_000, cache)
    const memo = session.add('离线可读')
    await session.save()
    const other = reader(cache)
    api.offline = true
    await other.refresh()
    await other.unlock('wrong')
    assert.equal(other.getSnapshot().status, 'locked')
    assert.equal(other.getSnapshot().memos.length, 0)
    await other.unlockWithRecovery(session.getSnapshot().recoveryCode!)
    assert.equal(other.getSnapshot().offline, true)
    assert.equal(other.getSnapshot().memos[0]?.content, '离线可读')
    other.add('离线新增')
    await other.save()
    assert.equal(other.getSnapshot().pendingSync, true)
    await assert.rejects(other.addImage(new Uint8Array(1), 'image/jpeg'), /联网/)
    const branch = reader(cache, 'default')
    await branch.refresh()
    assert.equal(branch.getSnapshot().status, 'error')
    api.offline = false
    api.failAuth = true
    await other.retrySync()
    assert.equal(other.getSnapshot().authFailed, true)
    assert.ok(other.getSnapshot().syncIssue)
    assert.equal(other.getSnapshot().preview, false)
    api.failAuth = false
    session.edit(memo.id, '重新联网')
    await session.save()
    await other.retrySync()
    assert.equal(other.getSnapshot().offline, false)
    assert.deepEqual(other.getSnapshot().memos.map(m => m.content).sort(), ['离线新增', '重新联网'].sort())
    assert.equal(other.getSnapshot().pendingSync, false)
    assert.equal(other.getSnapshot().preview, false)
  })

  it('accepts edits during a slow login renewal and never uploads them to a replacement vault', async () => {
    const cache = new MemoryCacheArea()
    const { session, api } = await unlockedSession(60_000, cache)
    session.add('以前的记录')
    await session.save()
    let release!: (value: string) => void
    const token = new Promise<string>(resolve => { release = resolve })
    const local = new GitHubVaultSession({
      owner: 'me', repo: 'flomo-data', token: 'demo', cache, autoSaveMs: 60_000, renew: () => token,
    })
    liveSessions.push(local)
    await local.refresh()
    const ready = new Promise<void>(resolve => {
      const stop = local.subscribe(() => {
        if (local.getSnapshot().status === 'unlocked') { stop(); resolve() }
      })
    })
    const opening = local.unlock('pw')
    await ready
    local.add('仅限旧库的笔记')
    await local.save()
    assert.equal(local.getSnapshot().syncing, true)
    const replacement = reader(new MemoryCacheArea())
    await replacement.reinitialize('pw2')
    const writes = api.writes.length
    release('renewed')
    await opening
    assert.match(local.getSnapshot().syncIssue ?? '', /保险库已移除或更换/)
    assert.equal(local.getSnapshot().pendingSync, true)
    assert.equal(local.getSnapshot().memos.length, 2)
    await local.save()
    await local.retrySync()
    assert.equal(api.writes.length, writes)
    assert.equal(replacement.getSnapshot().memos.length, 0)
  })

  it('waits for an encrypted quick capture before locking and rejects a failed backup', async () => {
    const cache = new MemoryCacheArea()
    const { session } = await unlockedSession(60_000, cache)
    const slot = session.drafts.captureSlot
    const set = cache.setItem.bind(cache)
    cache.setItem = () => {}
    session.drafts.backup(slot, { value: '输入中', base: '' })
    await assert.rejects(session.lock(), /草稿尚未写入本机/)
    assert.equal(session.getSnapshot().status, 'unlocked')
    cache.setItem = set
    session.drafts.backup(slot, { value: '输入完成', base: '' })
    await session.lock()
    assert.equal(session.getSnapshot().status, 'locked')
    await session.unlock('pw')
    assert.equal(session.drafts.get(slot)?.value, '输入完成')
    assert.equal(session.getSnapshot().memos.length, 0)
  })

  it('restores encrypted edits through offline reload and lock, then keeps both concurrent versions once', async () => {
    const cache = new MemoryCacheArea()
    const { session, api } = await unlockedSession(60_000, cache)
    const memo = session.add('共同版本')
    const removed = session.add('删除这一条')
    await session.save()
    const original = api.writes.length
    api.offline = true
    session.edit(memo.id, '本机版本')
    session.remove(removed.id)
    session.addTodo('本机待办')
    session.addTag('本机标签')
    await session.save()
    assert.equal(session.getSnapshot().offline, true)
    assert.equal(session.getSnapshot().pendingSync, true)
    assert.ok(cache.keys().some(key => key.includes(':pending:')))
    assert.ok(!cache.keys().some(key => /本机版本|本机待办|本机标签/.test(cache.getItem(key)!)))
    session.dispose()

    const reopened = reader(cache)
    await reopened.refresh()
    await reopened.unlock('pw')
    assert.equal(reopened.getSnapshot().memos[0]?.content, '本机版本')
    assert.equal(reopened.getSnapshot().trashed?.[0]?.id, removed.id)
    reopened.edit(memo.id, '本机最终稿')
    await reopened.lock()
    assert.equal(reopened.getSnapshot().status, 'locked')
    assert.equal(reopened.getSnapshot().memos.length, 0)
    assert.equal(reopened.getSnapshot().recoveryCode, null)
    await reopened.unlock('pw')
    assert.equal(reopened.getSnapshot().memos[0]?.content, '本机最终稿')
    assert.equal(reopened.getSnapshot().todos[0]?.content, '本机待办')
    assert.equal(api.writes.length, original)
    api.offline = false
    const writer = reader(new MemoryCacheArea())
    await writer.unlock('pw')
    writer.edit(memo.id, '另一台的修改')
    writer.addTodo('其他任务')
    writer.addTag('云端标签')
    await writer.save()
    await reopened.retrySync()
    await reopened.retrySync()
    assert.equal(reopened.getSnapshot().conflictCopies, 1)
    assert.equal(reopened.getSnapshot().pendingSync, false)
    assert.ok(!cache.keys().some(key => key.includes(':pending:')))
    const synced = reader(new MemoryCacheArea())
    await synced.unlock('pw')
    const snapshot = synced.getSnapshot()
    assert.deepEqual(snapshot.memos.map(m => m.content).sort(), ['另一台的修改', '本机最终稿'].sort())
    assert.deepEqual(snapshot.todos.map(t => t.content).sort(), ['本机待办', '其他任务'].sort())
    assert.deepEqual(snapshot.tags.map(t => t.tag).sort(), ['本机标签', '云端标签'].sort())
    assert.equal(snapshot.trashed?.[0]?.id, removed.id)
    assert.equal(snapshot.conflictCopies, 1, 'survives a fresh download')
    const copy = snapshot.memos.find(row => row.conflictOf === memo.id)!
    const originalNote = snapshot.memos.find(row => row.id === memo.id)!
    assert.equal(copy.content, '本机最终稿')
    synced.edit(memo.id, '已再次变化')
    await assert.rejects(synced.resolveConflict(copy, originalNote, '尝试合并'), /发生变化/)
    assert.equal(synced.getSnapshot().conflictCopies, 1)
    await synced.resolveConflict(copy, synced.getSnapshot().memos.find(row => row.id === memo.id), '合并版本 #校对')
    assert.equal(synced.getSnapshot().conflictCopies, 0)
    await reopened.checkSync(true)
    assert.deepEqual(reopened.getSnapshot().memos.map(row => row.content), ['合并版本 #校对'])
    assert.equal(reopened.getSnapshot().conflictCopies, 0)
    assert.ok(reopened.getSnapshot().trashed?.some(row => row.id === copy.id && !row.conflictOf))
  })

  it('keeps a second revision pending if an earlier upload completes while editing', async () => {
    const cache = new MemoryCacheArea()
    const { api, session } = await unlockedSession(60_000, cache)
    const memo = session.add('正在上传')
    let release!: () => void
    api.pause = new Promise(resolve => { release = resolve })
    const writing = session.save()
    await settle(20)
    session.edit(memo.id, '继续输入')
    release()
    await writing
    assert.equal(session.getSnapshot().pendingSync, true)
    await session.lock()
    api.offline = true
    await session.unlock('pw')
    assert.deepEqual(session.getSnapshot().memos.map(m => m.content), ['继续输入'])
    api.offline = false
    await session.retrySync()
    assert.equal(session.getSnapshot().pendingSync, false)
    assert.equal(session.getSnapshot().conflictCopies, 0)
  })

  it('reports local quota errors and keeps the only copy available until upload', async () => {
    const cache = new MemoryCacheArea()
    const { session, api } = await unlockedSession(60_000, cache)
    const set = cache.setItem.bind(cache)
    cache.setItem = (key, data) => { if (!key.includes(':pending:')) set(key, data) }
    api.offline = true
    session.add('写不进缓存')
    await session.save()
    assert.match(session.getSnapshot().localIssue ?? '', /勿关闭/)
    await session.lock()
    assert.equal(session.getSnapshot().status, 'unlocked')
    api.offline = false
    await session.retrySync()
    assert.equal(session.getSnapshot().pendingSync, false)
    assert.ok(!session.getSnapshot().localIssue)
  })

  it('repairs corrupted ciphertext and rejects writes after another device resets the vault', async () => {
    const cache = new MemoryCacheArea()
    const { session, api } = await unlockedSession(60_000, cache)
    session.add('之前的版本')
    session.addTodo('之前的待办')
    session.addTag('之前的标签')
    await session.save()
    // Populate validators using a real GET. A failed local decrypt must
    // invalidate the entire hint even if GitHub would reply 304.
    const seed = reader(cache)
    await seed.refresh()
    await seed.unlock('pw')
    seed.dispose()
    const key = cache.keys().find(k => k.startsWith('flomo-sim:cache:v2:'))!
    const snapshot = JSON.parse(cache.getItem(key)!)
    assert.ok(snapshot.files.todo.etag && snapshot.files.tags.etag)
    snapshot.files.todo.text = 'broken'
    snapshot.files.tags.text = 'broken'
    snapshot.files.months[Object.keys(snapshot.files.months)[0]!].text = 'broken'
    cache.setItem(key, JSON.stringify(snapshot))
    const other = reader(cache)
    await other.refresh()
    await other.unlock('pw')
    assert.equal(other.getSnapshot().memos[0]?.content, '之前的版本')
    assert.equal(other.getSnapshot().todos[0]?.content, '之前的待办')
    assert.equal(other.getSnapshot().tags[0]?.tag, '之前的标签')
    assert.deepEqual(api.notModified, [])
    assert.equal(other.getSnapshot().startup?.hits, 0)
    const stale = reader(cache)
    await stale.refresh()
    await session.reinitialize('password2')
    await stale.unlock('pw')
    assert.equal(stale.getSnapshot().status, 'locked')
    assert.equal(stale.getSnapshot().memos.length, 0)
    assert.throws(() => stale.add('禁止跨库写入'))
    await stale.unlock('password2')
    assert.equal(stale.getSnapshot().status, 'unlocked')
    assert.equal(stale.getSnapshot().memos.length, 0)
    assert.ok(api.writes.length > 0)
  })

  it('keeps the last complete snapshot on partial failure, then removes a remotely deleted month', async () => {
    const cache = new MemoryCacheArea()
    const { session, api } = await unlockedSession(60_000, cache)
    const note = session.add('完整副本')
    session.addTodo('完整待办')
    await session.save()
    const other = reader(cache)
    await other.refresh()
    const key = cache.keys().find(k => k.startsWith('flomo-sim:cache:v2:'))!
    const before = cache.getItem(key)
    const path = api.writes.find(p => p.startsWith('data/'))!
    // A device updates a shard but the fetch for its contents is incomplete.
    const writer = reader(new MemoryCacheArea())
    await writer.unlock('pw')
    writer.edit(note.id, '新版本')
    writer.addTodo('新待办')
    await writer.save()
    api.files.set(path, btoa('truncated'))
    await other.unlock('pw')
    assert.equal(other.getSnapshot().memos[0]?.content, '完整副本')
    assert.equal(other.getSnapshot().todos.length, 1)
    assert.ok(other.getSnapshot().syncIssue)
    assert.equal(other.getSnapshot().preview, false)
    assert.equal(other.getSnapshot().syncing, false)
    assert.equal(cache.getItem(key), before)
    api.files.delete(path)
    await other.retrySync()
    assert.equal(other.getSnapshot().memos.length, 0)
    assert.equal(other.getSnapshot().todos.length, 2)
    assert.equal(other.getSnapshot().preview, false)
    assert.deepEqual(JSON.parse(cache.getItem(key)!).files.months, {})
  })

  it('does not repopulate the cache or reopen a disposed session after a pending fetch', async () => {
    const cache = new MemoryCacheArea()
    const { api, session } = await unlockedSession(60_000, cache)
    session.add('待断开')
    await session.save()
    let release!: () => void
    api.pause = new Promise(resolve => { release = resolve })
    const pending = reader(cache)
    await pending.refresh()
    const opening = pending.unlock('pw')
    pending.clearCache()
    pending.dispose()
    release()
    await opening
    assert.equal(cache.size, 0)
    assert.equal(pending.getSnapshot().memos.length, 0)
  })
})

describe('device trust', () => {
  const originalLocalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const backing = new Map<string, string>()

  afterEach(() => {
    backing.clear()
    if (originalLocalStorage) {
      Object.defineProperty(globalThis, 'localStorage', originalLocalStorage)
    } else {
      delete (globalThis as Record<string, unknown>).localStorage
    }
  })

  /**
   * Put a working `localStorage` in place, so the trust store has somewhere to
   * live in a Node test.
   * @returns the backing map, for assertions.
   */
  function stubLocalStorage(): Map<string, string> {
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      writable: true,
      value: {
        getItem: (key: string) => backing.get(key) ?? null,
        setItem: (key: string, value: string) => void backing.set(key, value),
        removeItem: (key: string) => void backing.delete(key),
      },
    })
    return backing
  }

  it('opens a refresh without the password for three days after one entry', async () => {
    stubLocalStorage()
    const { session } = await unlockedSession()
    await session.lock()
    await session.unlock('pw', { remember: true })
    assert.equal(loadTrust()?.key.length, 44, 'the derived key is stored, not the password')

    session.add('刷新之后还在 #信任')
    await session.save()
    session.dispose()

    const reopened = new GitHubVaultSession({
      owner: 'me',
      repo: 'flomo-data',
      token: 'ghp_x',
      autoSaveMs: 60_000,
    })
    liveSessions.push(reopened)
    await reopened.refresh()

    assert.equal(reopened.getSnapshot().status, 'unlocked', 'no gate: the trust opened the vault')
    assert.equal(reopened.getSnapshot().memos.length, 1, 'and the notes are all there')
    assert.equal(reopened.getSnapshot().memos[0]?.content, '刷新之后还在 #信任')
  })

  it('stores nothing when the box is unticked', async () => {
    stubLocalStorage()
    await unlockedSession()

    assert.equal(loadTrust(), null, 'no remembered key without the opt-in')
  })

  it('discards a remembered key that no longer opens the vault', async () => {
    stubLocalStorage()
    const { session } = await unlockedSession()
    session.dispose()

    // A key from some other vault: well-formed, wrong vault.
    saveTrust('c3RvcmVuIGtleSBmcm9tIGFub3RoZXIgdmF1bHQ9PQ==')

    const reopened = new GitHubVaultSession({
      owner: 'me',
      repo: 'flomo-data',
      token: 'ghp_x',
      autoSaveMs: 60_000,
    })
    liveSessions.push(reopened)
    await reopened.refresh()

    assert.equal(reopened.getSnapshot().status, 'locked', 'a foreign key does not open the vault')
    assert.equal(loadTrust(), null, 'and it was cleared rather than retried forever')
  })
})

describe('re-initializing through the session', () => {
  /**
   * Install a `localStorage` stand-in for this block.
   *
   * The device-trust suite has its own copy scoped to that describe; this block
   * needs the same thing but must not depend on a helper declared there.
   * @returns the backing map, for assertions.
   */
  function stubStorage(): Map<string, string> {
    const backing = new Map<string, string>()
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      writable: true,
      value: {
        getItem: (key: string) => backing.get(key) ?? null,
        setItem: (key: string, value: string) => void backing.set(key, value),
        removeItem: (key: string) => void backing.delete(key),
      },
    })
    return backing
  }

  it('archives the old shard, keeps the repository usable, and surfaces the new recovery code', async () => {
    stubStorage()
    const api = new FakeGitHub()
    globalThis.fetch = api.fetch as unknown as typeof fetch
    const area = new MemoryCacheArea()

    const session = new GitHubVaultSession({
      owner: 'me',
      repo: 'flomo-data',
      token: 'ghp_x',
      autoSaveMs: 60_000,
      // The cache is the point: it wraps the store, and a delete that did not
      // reach through it would leave re-initialization unable to move anything.
      cache: area,
    })
    liveSessions.push(session)

    await session.create('old password 123', { remember: true })
    assert.ok(loadTrust(), 'the first vault remembered its key')
    session.add('旧笔记 #before')
    await session.save()

    await session.reinitialize('new password 456', { remember: false })

    const snapshot = session.getSnapshot()
    assert.equal(snapshot.status, 'unlocked')
    assert.equal(snapshot.memos.length, 0, 'the new vault starts empty')
    assert.ok(snapshot.recoveryCode, 'the new recovery code is shown once')
    assert.equal(loadTrust(), null, 'the old trusted key was dropped')

    // The previous ciphertext is still in the repository, under a backup dir.
    const archived = [...api.files.keys()].filter((path) => path.startsWith('data/bak-'))
    assert.ok(archived.length >= 1, 'the old shard was archived, not deleted outright')
    const liveShards = [...api.files.keys()].filter((path) =>
      /^data\/(?!bak-)\d{4}-\d{2}\.json$/.test(path),
    )
    assert.deepEqual(liveShards, [], 'and it is no longer on the live path')

    // The vault really is a new one: the old password no longer opens it.
    await session.refresh()
    assert.equal(session.getSnapshot().status, 'locked')
    await session.unlock('old password 123')
    assert.equal(session.getSnapshot().status, 'locked', 'the old password is refused')

    await session.unlock('new password 456')
    assert.equal(session.getSnapshot().status, 'unlocked', 'the new password works')
  })
})
