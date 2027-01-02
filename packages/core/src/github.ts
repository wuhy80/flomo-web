/**
 * A thin, dependency-free client for the GitHub Contents API.
 *
 * This is the only place flomo-sim talks to the network. It is deliberately
 * dumb: it moves UTF-8 text in and out of one repository and knows nothing
 * about vaults, shards or memos. The vault layer above it owns all of that.
 *
 * A fine-grained PAT scoped to a single private repository's *Contents* is all
 * that is ever needed. Even if that token leaks, the repository only ever holds
 * ciphertext, so the notes stay unreadable without the password.
 *
 * @module @flomo/core/github
 */

const API_BASE = 'https://api.github.com'
const API_VERSION = '2022-11-28'

/** Soft ceiling past which the Contents API gets slow; shards should stay under it. */
export const RECOMMENDED_MAX_BYTES = 1_000_000

/** How long a read may take before the client gives up on it. */
const READ_TIMEOUT_MS = 30_000

/**
 * Writes upload up to a megabyte of base64 and GitHub commits server-side, so
 * they get more room than reads — but still a bound.
 */
const WRITE_TIMEOUT_MS = 120_000

/** Pauses before the second and third attempts at a read a retry could fix. */
const RETRY_DELAYS_MS: readonly number[] = [500, 1_500]

/**
 * The longest wait the client sits out before trying a read again. GitHub asks
 * for far longer ones once the hourly quota is gone, and that is a case for
 * telling the user when to come back, not for a timer.
 */
const MAX_RETRY_WAIT_MS = 5_000

/** Any non-2xx response from GitHub. */
export class GitHubError extends Error {
  override readonly name: string = 'GitHubError'

  /** The HTTP status code. */
  readonly status: number

  /** The repository path involved. */
  readonly path: string

  /**
   * @param message - human-readable summary.
   * @param status - the HTTP status code.
   * @param path - the repository path involved.
   * @param options - `cause`, when this error stands in for another.
   */
  constructor(message: string, status: number, path: string, options?: ErrorOptions) {
    super(message, options)
    this.status = status
    this.path = path
  }
}

/**
 * A write lost a race: the blob changed since we read its sha.
 *
 * With a single user this is rare, and it only ever happens when two devices
 * save within the same moment. Re-reading and retrying is the correct fix.
 */
export class GitHubConflictError extends GitHubError {
  override readonly name: string = 'GitHubConflictError'
}

/**
 * Whether a rejected request was the deadline firing rather than the network.
 * @param error - what `fetch` rejected with.
 * @returns true for a timeout or an abort.
 */
function isDeadline(error: unknown): boolean {
  const name = (error as { name?: unknown } | null)?.name
  return name === 'TimeoutError' || name === 'AbortError'
}

/**
 * Pause before trying again.
 * @param ms - how long.
 * @returns a promise that settles when the pause is over.
 */
function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/**
 * How long GitHub asked the client to wait, when it did.
 * @param response - the failed response.
 * @returns the wait in milliseconds, or undefined when no header said.
 */
function retryAfterMs(response: Response): number | undefined {
  const header = response.headers.get('retry-after')
  if (header === null) return undefined
  const seconds = Number(header)
  return Number.isFinite(seconds) && seconds >= 0 ? seconds * 1000 : undefined
}

/**
 * When GitHub's hourly quota comes back, in units a person reads.
 * @param response - the 403 or 429 that carried the rate-limit headers.
 * @returns the wait, or undefined when the headers do not describe an exhausted quota.
 */
function quotaWait(response: Response): string | undefined {
  if (response.headers.get('x-ratelimit-remaining') !== '0') return undefined
  const reset = Number(response.headers.get('x-ratelimit-reset'))
  if (!Number.isFinite(reset)) return undefined
  const minutes = Math.max(1, Math.round((reset * 1000 - Date.now()) / 60_000))
  return minutes < 60 ? `${minutes} 分钟` : `${Math.round(minutes / 60)} 小时`
}

/**
 * Send one request under a deadline.
 *
 * Without one, a connection that simply stops answering holds the save — and
 * the refresh queued behind it — for as long as the browser cares to wait. The
 * timeout turns that into an ordinary failure the callers already know how to
 * show; for a write whose request may nonetheless have landed, it is followed
 * by the 409 that the conflict path recovers from.
 * @param doFetch - the fetch to use.
 * @param url - the absolute URL.
 * @param init - method, headers and body.
 * @param timeout - how long to wait, in milliseconds.
 * @param path - the repository path, for the error.
 * @returns the response, whatever its status.
 * @throws {GitHubError} when the deadline passed.
 */
async function deadline(
  doFetch: typeof fetch,
  url: string,
  init: RequestInit,
  timeout: number,
  path: string,
): Promise<Response> {
  try {
    return await doFetch(url, { ...init, signal: AbortSignal.timeout(timeout) })
  } catch (error) {
    if (isDeadline(error)) {
      throw new GitHubError(
        `请求 GitHub 超时（${Math.round(timeout / 1000)} 秒），请检查网络后重试。`,
        0,
        path,
      )
    }
    throw error
  }
}

/** One entry in a repository directory listing. */
export interface GitHubDirEntry {
  name: string
  path: string
  sha: string
}

/** A file's decoded contents together with the blob sha needed to update it. */
export interface GitHubFile {
  text: string
  sha: string
  /** Optional validator from a GET. It is not the blob SHA used for PUTs. */
  etag?: string
}

/** A binary blob's bytes and blob sha, the media analogue of {@link GitHubFile}. */
export interface GitHubBlob {
  bytes: Uint8Array
  sha: string
}

/** The outcome of a connect-time token check. */
export interface RepoAccessCheck {
  /** Whether the token can read this private notebook repository. */
  ok: boolean
  /** Why the check failed, in the categories the connect form can explain. */
  reason?: 'bad-token' | 'no-repo' | 'owner-mismatch' | 'not-private' | 'invalid-metadata' | 'http' | 'network'
  /** The explanation, ready to show under the form. */
  message?: string
}

/** Connection settings for one repository. */
export interface GitHubContentsOptions {
  /** Fine-grained PAT. */
  token: string
  /** Repository owner, user or organization. */
  owner: string
  /** Repository name. */
  repo: string
  /** Target branch; omitted lets GitHub use the repository default. */
  branch?: string
  /**
   * API base URL.
   *
   * Overridable so the client can be pointed at GitHub Enterprise — and so the
   * request shapes, base64 handling and status mapping can be tested against a
   * local server rather than only against a fake that skips all of it.
   */
  apiBase?: string
  /** Injection point for tests. */
  fetchImpl?: typeof fetch
  /**
   * Pauses before the second and third attempts at a read that a retry could
   * fix. Injection point for tests; the production schedule is the default.
   */
  retryDelays?: readonly number[]
}

/**
 * Encode UTF-8 text as GitHub wants it: base64 of the raw bytes.
 * @param text - the text to encode.
 * @returns padded base64 with no line breaks.
 */
function encodeContent(text: string): string {
  const bytes = new TextEncoder().encode(text)
  let binary = ''
  const CHUNK = 0x8000
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK))
  }
  return btoa(binary)
}

/**
 * Decode the base64 GitHub returns, which may contain embedded newlines.
 * @param base64 - the API payload.
 * @returns the decoded UTF-8 text.
 */
function decodeContent(base64: string): string {
  return new TextDecoder().decode(decodeBytes(base64))
}

/**
 * Encode raw bytes as GitHub wants it: base64 with no line breaks.
 * @param bytes - the bytes to encode.
 * @returns padded base64.
 */
function encodeBytes(bytes: Uint8Array): string {
  let binary = ''
  const CHUNK = 0x8000
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK))
  }
  return btoa(binary)
}

/**
 * Decode base64 into raw bytes.
 * @param base64 - the API payload, newlines allowed.
 * @returns the bytes.
 */
function decodeBytes(base64: string): Uint8Array {
  const clean = base64.replace(/\s+/g, '')
  const binary = atob(clean)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
  return bytes
}

/** Text in and out of one GitHub repository. */
export class GitHubContentsStore {
  private readonly token: string
  private readonly owner: string
  private readonly repo: string
  private readonly branch: string | undefined
  private readonly apiBase: string
  private readonly doFetch: typeof fetch
  private readonly retryDelays: readonly number[]

  /**
   * @param options - token, repository coordinates, branch and API base.
   */
  constructor(options: GitHubContentsOptions) {
    this.token = options.token
    this.owner = options.owner
    this.repo = options.repo
    this.branch = options.branch
    this.apiBase = options.apiBase ?? API_BASE
    this.doFetch = options.fetchImpl ?? globalThis.fetch.bind(globalThis)
    this.retryDelays = options.retryDelays ?? RETRY_DELAYS_MS
  }

  /** @returns the repository coordinates as `owner/repo`. */
  get slug(): string {
    return `${this.owner}/${this.repo}`
  }

  /**
   * Build the request headers for one call.
   * @returns GitHub's required headers.
   */
  private headers(): Record<string, string> {
    return {
      Authorization: `Bearer ${this.token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': API_VERSION,
      'Content-Type': 'application/json',
    }
  }

  /**
   * Build an absolute API URL, appending the branch ref when set.
   * @param path - API path below the base, e.g. `/repos/o/r/contents/a.json`.
   * @returns the full URL.
   */
  private url(path: string): string {
    const base = `${this.apiBase}${path}`
    if (!this.branch) return base
    return `${base}${path.includes('?') ? '&' : '?'}ref=${encodeURIComponent(this.branch)}`
  }

  /**
   * Pull a readable message out of a failed response.
   * @param response - the failed response.
   * @returns GitHub's `message` field when present.
   */
  private async describe(response: Response): Promise<string> {
    try {
      const body = (await response.json()) as { message?: string }
      if (body.message) return body.message
    } catch {
      /* body was not JSON; fall through to the status text */
    }
    return response.statusText || `HTTP ${response.status}`
  }

  /**
   * Read, retrying what a retry can fix.
   *
   * Reads only: a write that failed may still have landed, so repeating one is
   * the conflict path's decision rather than this layer's. A dropped
   * connection, a 5xx or a 429 gets up to two more attempts, honouring a short
   * `Retry-After`; the last response comes back for the caller to interpret.
   * @param url - the absolute URL.
   * @param path - the repository path, for errors.
   * @param headers - request headers; defaults to {@link GitHubContentsStore.headers}.
   * @returns the response, whatever its status.
   */
  private async read(
    url: string,
    path: string,
    headers: Record<string, string> = this.headers(),
  ): Promise<Response> {
    const delays = this.retryDelays
    for (let attempt = 0; ; attempt += 1) {
      const last = attempt >= delays.length
      let response: Response
      try {
        response = await deadline(this.doFetch, url, { headers }, READ_TIMEOUT_MS, path)
      } catch (error) {
        // `fetch` reports a dropped connection as a TypeError. Anything else —
        // a deadline, an abort — already says exactly what went wrong.
        if (last || !(error instanceof TypeError)) throw error
        await sleep(delays[attempt] ?? 0)
        continue
      }
      if (last || (response.status !== 429 && response.status < 500)) return response
      const wait = retryAfterMs(response) ?? delays[attempt] ?? 0
      if (wait > MAX_RETRY_WAIT_MS) return response
      await sleep(wait)
    }
  }

  /**
   * The error for a failed response.
   *
   * GitHub's own text is kept — it is what makes a 401 or a 422 actionable —
   * except for an exhausted quota, which GitHub phrases as a paragraph about
   * authenticated requests rather than as a time to come back.
   * @param response - the failed response.
   * @param path - the repository path involved.
   * @returns the error to throw.
   */
  private async failure(response: Response, path: string): Promise<GitHubError> {
    if (response.status === 403 || response.status === 429) {
      const wait = quotaWait(response)
      if (wait !== undefined) {
        return new GitHubError(
          `GitHub API 配额已用完，约 ${wait}后恢复；未保存的修改会留在当前页面，请到时重试。`,
          response.status,
          path,
        )
      }
    }
    return new GitHubError(await this.describe(response), response.status, path)
  }

  /**
   * Connect-time check: one metadata read of the repository, so a wrong or
   * expired token is refused at the connect form instead of haunting the user
   * at unlock with a `Bad credentials` that looks like a password problem.
   *
   * The metadata endpoint is the one call every fine-grained token can make
   * against its selected repositories (Metadata: read is built in), so this
   * works with the minimal Contents-only token the connect form asks for.
   *
   * Both connection methods require GitHub to confirm the configured owner
   * and a private repository before any notebook data is sent.
   * @returns whether the repository is suitable for a new connection.
   */
  async verifyAccess(): Promise<RepoAccessCheck> {
    let response: Response
    try {
      // The repo endpoint takes no ref: build the URL directly rather than
      // through url(), which appends the branch.
      response = await this.read(`${this.apiBase}/repos/${this.owner}/${this.repo}`, '')
    } catch (error) {
      return {
        ok: false,
        reason: 'network',
        // A deadline already explains itself; only a dropped connection needs the generic text.
        message: error instanceof GitHubError ? error.message : '无法连接 GitHub，请检查网络后重试。',
      }
    }
    if (response.ok) {
      const body = await response.json().catch(() => null) as {
        owner?: { login?: unknown }
        private?: unknown
        visibility?: unknown
      } | null
      const owner = body?.owner?.login
      if (typeof owner === 'string' && owner.toLowerCase() !== this.owner.toLowerCase()) {
        return {
          ok: false,
          reason: 'owner-mismatch',
          message: `这个仓库属于 ${owner}，不属于 ${this.owner}，请检查 GitHub 用户名与仓库名。`,
        }
      }
      if (body?.private === false || body?.visibility === 'public' || body?.visibility === 'internal') {
        return {
          ok: false,
          reason: 'not-private',
          message: `${this.slug} 不是私有仓库。请先在 GitHub 将它设为私有，或选择其他私有仓库。`,
        }
      }
      if (typeof owner !== 'string' || body?.private !== true ||
        (body.visibility !== undefined && body.visibility !== 'private')) {
        return {
          ok: false,
          reason: 'invalid-metadata',
          message: '无法确认仓库归属及私有状态，请检查 GitHub 仓库设置后重试。',
        }
      }
      return { ok: true }
    }
    if (response.status === 401) {
      return {
        ok: false,
        reason: 'bad-token',
        message: '令牌无效或已过期，请在 GitHub 重新生成后填入。',
      }
    }
    if (response.status === 404) {
      return {
        ok: false,
        reason: 'no-repo',
        message: '仓库不存在，或令牌没有访问这个仓库的权限。',
      }
    }
    return {
      ok: false,
      reason: 'http',
      message: `GitHub 校验失败（HTTP ${response.status}）：${(await this.failure(response, '')).message}`,
    }
  }

  /**
   * Read a file's text and blob sha.
   * @param path - repository path, e.g. `vault.json`.
   * @param previous - previously verified response for this same repository, ref and path.
   * @returns the file, or `null` when it does not exist yet.
   */
  async readText(path: string, previous?: GitHubFile | null): Promise<GitHubFile | null> {
    const url = this.url(`/repos/${this.owner}/${this.repo}/contents/${path}`)
    const headers = this.headers()
    // Accept a single quoted ETag, including GitHub's weak form. Old local
    // snapshots without validators still use the ordinary one-request path.
    const validator = previous?.sha && previous.etag
    const conditional = typeof validator === 'string' && /^(?:W\/)?"[!#-~]{1,256}"$/.test(validator)
    if (conditional) headers['If-None-Match'] = validator
    let response = await this.read(url, path, headers)
    if (previous && conditional && response.status === 304) return previous
    if (conditional && response.status === 412) response = await this.read(url, path)
    if (response.status === 404) return null
    if (!response.ok) {
      throw await this.failure(response, path)
    }
    const body = (await response.json()) as { content?: string; sha?: string }
    if (typeof body.content !== 'string' || typeof body.sha !== 'string') {
      throw new GitHubError('响应缺少 content/sha 字段，可能指向了目录而非文件。', response.status, path)
    }
    const etag = response.headers.get('etag')
    return { text: decodeContent(body.content), sha: body.sha, ...(etag && { etag }) }
  }

  /**
   * Create or overwrite a file.
   * @param path - repository path.
   * @param text - new UTF-8 contents.
   * @param options - `sha` of the blob being replaced (omit when creating), and
   * the commit message.
   * @returns the new blob sha.
   * @throws {GitHubConflictError} when the file changed under us.
   */
  async writeText(
    path: string,
    text: string,
    options: { sha?: string; message: string },
  ): Promise<string> {
    const bytes = new TextEncoder().encode(text).length
    if (bytes > RECOMMENDED_MAX_BYTES) {
      throw new GitHubError(
        `文件体积 ${bytes} 字节，超过 Contents API 的建议上限；请检查分片逻辑。`,
        413,
        path,
      )
    }
    const payload: Record<string, unknown> = {
      message: options.message,
      content: encodeContent(text),
    }
    if (options.sha) payload.sha = options.sha
    if (this.branch) payload.branch = this.branch

    const response = await deadline(
      this.doFetch,
      `${this.apiBase}/repos/${this.owner}/${this.repo}/contents/${path}`,
      { method: 'PUT', headers: this.headers(), body: JSON.stringify(payload) },
      WRITE_TIMEOUT_MS,
      path,
    )
    if (response.status === 409 || response.status === 422) {
      throw new GitHubConflictError(
        '写入冲突：远端文件已被其他设备修改。',
        response.status,
        path,
      )
    }
    if (!response.ok) {
      throw await this.failure(response, path)
    }
    const body = (await response.json()) as { content?: { sha?: string } }
    const sha = body.content?.sha
    if (!sha) throw new GitHubError('写入成功但响应缺少 sha。', response.status, path)
    return sha
  }

  /**
   * Delete a file.
   *
   * Used to archive originals during reinitialization or retire superseded
   * multipart data. The required `sha` prevents deleting a file that changed.
   * @param path - repository path.
   * @param options - the blob sha being deleted, and the commit message.
   * @throws {GitHubConflictError} when the file changed under us.
   * @throws {GitHubError} on any other failure.
   */
  async deleteText(path: string, options: { sha: string; message: string }): Promise<void> {
    const payload: Record<string, unknown> = {
      message: options.message,
      sha: options.sha,
    }
    if (this.branch) payload.branch = this.branch

    const response = await deadline(
      this.doFetch,
      `${this.apiBase}/repos/${this.owner}/${this.repo}/contents/${path}`,
      { method: 'DELETE', headers: this.headers(), body: JSON.stringify(payload) },
      WRITE_TIMEOUT_MS,
      path,
    )
    if (response.status === 409 || response.status === 422) {
      throw new GitHubConflictError('删除冲突：远端文件已被其他设备修改。', response.status, path)
    }
    if (!response.ok) {
      throw await this.failure(response, path)
    }
  }

  /**
   * Read a binary blob, for media.
   * @param path - repository path.
   * @returns the bytes and blob sha, or `null` when absent.
   * @throws {GitHubError} on any non-404 failure.
   */
  async readBlob(path: string): Promise<GitHubBlob | null> {
    const response = await this.read(
      this.url(`/repos/${this.owner}/${this.repo}/contents/${path}`),
      path,
      { ...this.headers(), Accept: 'application/vnd.github+json' },
    )
    if (response.status === 404) return null
    if (!response.ok) {
      throw await this.failure(response, path)
    }
    const body = (await response.json()) as { content?: string; sha?: string; encoding?: string }
    if (typeof body.sha !== 'string') {
      throw new GitHubError('响应缺少 sha 字段。', response.status, path)
    }
    // The Contents API inlines base64 only for files up to 1 MB; anything larger
    // comes back as `content: ""` with `encoding: "none"`. Asking the same
    // endpoint for `Accept: application/vnd.github.raw` is supposed to stream
    // the bytes, but some setups answer that with the JSON metadata document
    // instead (its fields — name/path/sha/size/url/html_url/git_url/download_url
    // — then end up decoded as if they were the picture). The Git Blobs API is
    // keyed by the sha we already hold and always answers base64, so use that.
    if (typeof body.content !== 'string' || body.content === '' || body.encoding === 'none') {
      const blob = await this.read(
        this.url(`/repos/${this.owner}/${this.repo}/git/blobs/${body.sha}`),
        path,
        { ...this.headers(), Accept: 'application/vnd.github+json' },
      )
      if (blob.status === 404) return null
      if (!blob.ok) {
        throw await this.failure(blob, path)
      }
      const blobBody = (await blob.json()) as { content?: string; encoding?: string }
      if (typeof blobBody.content !== 'string' || blobBody.encoding !== 'base64') {
        throw new GitHubError('Git blob 响应缺少 base64 内容。', blob.status, path)
      }
      return { bytes: decodeBytes(blobBody.content), sha: body.sha }
    }
    return { bytes: decodeBytes(body.content), sha: body.sha }
  }

  /**
   * Create or overwrite a binary blob, for media.
   * @param path - repository path.
   * @param bytes - the raw bytes to store.
   * @param options - `sha` of the blob being replaced (omit when creating), and
   * the commit message.
   * @returns the new blob sha.
   * @throws {GitHubConflictError} when the blob changed under us.
   */
  async writeBlob(
    path: string,
    bytes: Uint8Array,
    options: { sha?: string; message: string },
  ): Promise<string> {
    const payload: Record<string, unknown> = {
      message: options.message,
      content: encodeBytes(bytes),
    }
    if (options.sha) payload.sha = options.sha
    if (this.branch) payload.branch = this.branch

    const response = await deadline(
      this.doFetch,
      `${this.apiBase}/repos/${this.owner}/${this.repo}/contents/${path}`,
      { method: 'PUT', headers: this.headers(), body: JSON.stringify(payload) },
      WRITE_TIMEOUT_MS,
      path,
    )
    if (response.status === 409 || response.status === 422) {
      throw new GitHubConflictError('写入冲突：远端文件已被其他设备修改。', response.status, path)
    }
    if (!response.ok) {
      throw await this.failure(response, path)
    }
    const body = (await response.json()) as { content?: { sha?: string } }
    const sha = body.content?.sha
    if (!sha) throw new GitHubError('写入成功但响应缺少 sha。', response.status, path)
    return sha
  }

  /**
   * List a directory's files.
   * @param dir - repository directory path, e.g. `data`.
   * @returns its entries, or an empty array when the directory is absent.
   */
  async listDir(dir: string): Promise<GitHubDirEntry[]> {
    const response = await this.read(this.url(`/repos/${this.owner}/${this.repo}/contents/${dir}`), dir)
    if (response.status === 404) return []
    if (!response.ok) {
      throw await this.failure(response, dir)
    }
    const body = (await response.json()) as unknown
    if (!Array.isArray(body)) {
      throw new GitHubError('期望目录列表，却收到了文件内容。', response.status, dir)
    }
    return body.flatMap((entry) => {
      const e = entry as { name?: unknown; path?: unknown; sha?: unknown; type?: unknown }
      if (e.type !== 'file' || typeof e.name !== 'string' || typeof e.path !== 'string') {
        return []
      }
      return [{ name: e.name, path: e.path, sha: typeof e.sha === 'string' ? e.sha : '' }]
    })
  }

}

/** How to create a repository. */
export interface CreateRepoOptions {
  /** A PAT permitted to create repositories. */
  token: string
  /** Repository name. */
  name: string
  /** API base URL; overridable for GitHub Enterprise and for tests. */
  apiBase?: string
  /** Injection point for tests. */
  fetchImpl?: typeof fetch
}

/**
 * Create a private repository for a user account, if it does not exist yet.
 *
 * Used only by first-run onboarding, so that setting up a data store is one
 * click rather than a manual trip to github.com.
 * @param options - token, name, and optional API base.
 * @returns the repository coordinates.
 */
export async function createPrivateRepo(
  options: CreateRepoOptions,
): Promise<{ owner: string; repo: string }> {
  const doFetch = options.fetchImpl ?? globalThis.fetch.bind(globalThis)
  const response = await deadline(
    doFetch,
    `${options.apiBase ?? API_BASE}/user/repos`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${options.token}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': API_VERSION,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        name: options.name,
        private: true,
        auto_init: true,
        description: 'flomo-sim encrypted memo store',
      }),
    },
    WRITE_TIMEOUT_MS,
    options.name,
  )
  if (!response.ok) {
    let message = response.statusText
    try {
      message = ((await response.json()) as { message?: string }).message ?? message
    } catch {
      /* not JSON */
    }
    throw new GitHubError(message, response.status, options.name)
  }
  const body = (await response.json()) as { owner?: { login?: string }; name?: string }
  const owner = body.owner?.login
  const repo = body.name
  if (!owner || !repo) {
    throw new GitHubError('仓库已创建，但响应缺少 owner/name。', response.status, options.name)
  }
  return { owner, repo }
}
