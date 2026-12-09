/**
 * Media on S3-compatible object storage (Cloudflare R2), uploaded straight from
 * the browser.
 *
 * Why this exists: the vault keeps its ciphertext in a Git repository, and Git
 * never forgets — every screenshot ever attached stays in history, so a few
 * years of notes turns a 2 MB repository into a gigabyte one. Object storage
 * has a lifecycle, no egress bill on R2, and a free tier larger than any
 * personal notebook needs.
 *
 * What moves: the *ciphertext*. Sealing happens before the upload, so the
 * bucket only ever sees the same opaque `{iv, ct}` the repository saw; the
 * bucket never holds a key and never sees a picture.
 *
 * Credentials: a bucket-scoped R2 token kept in the browser, exactly like the
 * GitHub PAT beside it — read/write on one bucket, nothing else.
 *
 * @module @flomo/core/r2
 */

/** Where the bucket is and how to sign requests to it. */
export interface R2Config {
  /** Account endpoint, e.g. `https://<account>.r2.cloudflarestorage.com`. */
  endpoint: string
  /** Bucket name. */
  bucket: string
  /** Access key id of a token scoped to this bucket. */
  accessKeyId: string
  /** Secret of that token. */
  secretAccessKey: string
  /** Signing region; R2 accepts `auto`. */
  region?: string
  /** Key prefix inside the bucket, so one bucket can host several notebooks. */
  prefix?: string
}

/** A sink for sealed media bytes, addressed by a ref the memo body carries. */
export interface ExternalMediaStore {
  /**
   * Upload one sealed image.
   * @param day - `YYYY-MM-DD`, used as the object's directory.
   * @param name - the object filename, already unique.
   * @param bytes - the sealed payload.
   * @returns the ref to put in the memo body.
   */
  put(day: string, name: string, bytes: Uint8Array): Promise<string>
  /**
   * Fetch one sealed image.
   * @param ref - a ref previously returned by {@link ExternalMediaStore.put}.
   * @returns the sealed payload.
   */
  get(ref: string): Promise<Uint8Array>
}

/** The ref prefix that marks an object as living outside the repository. */
export const EXTERNAL_MEDIA_PREFIX = 'r2/'

/**
 * Whether a media ref points at object storage rather than the repository.
 * @param ref - the ref from a memo body.
 * @returns true when it is an object-storage ref.
 */
export function isExternalMediaRef(ref: string): boolean {
  return ref.startsWith(EXTERNAL_MEDIA_PREFIX)
}

/** Hex-encode bytes, lower case, as SigV4 wants. */
function hex(bytes: ArrayBuffer | Uint8Array): string {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  let out = ''
  for (const byte of view) out += byte.toString(16).padStart(2, '0')
  return out
}

/**
 * SHA-256 of a byte string, hex encoded.
 * @param data - the bytes to hash.
 * @returns the digest.
 */
async function sha256Hex(data: Uint8Array): Promise<string> {
  return hex(await crypto.subtle.digest('SHA-256', data as unknown as BufferSource))
}

/**
 * HMAC-SHA256.
 * @param key - the key bytes.
 * @param data - the message.
 * @returns the raw tag.
 */
async function hmac(key: Uint8Array, data: string): Promise<Uint8Array> {
  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    key as unknown as BufferSource,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const tag = await crypto.subtle.sign('HMAC', cryptoKey, new TextEncoder().encode(data))
  return new Uint8Array(tag)
}

/**
 * Encode an object key for a URL path, keeping the slashes.
 * @param key - the raw key.
 * @returns the encoded path.
 */
function encodeKey(key: string): string {
  return key.split('/').map(encodeURIComponent).join('/')
}

/**
 * Format a date as the two SigV4 stamps.
 * @param now - the instant to sign.
 * @returns `YYYYMMDDTHHMMSSZ` and `YYYYMMDD`.
 */
function stamps(now: Date): { amzDate: string; dateStamp: string } {
  const iso = now.toISOString().replace(/[:-]|\.\d{3}/g, '')
  return { amzDate: iso, dateStamp: iso.slice(0, 8) }
}

/**
 * Build the SigV4 `Authorization` header for one request.
 * @param params - method, host, path, payload hash, credentials and time.
 * @returns the header value.
 */
async function signRequest(params: {
  method: 'GET' | 'PUT'
  host: string
  path: string
  payloadHash: string
  accessKeyId: string
  secretAccessKey: string
  region: string
  amzDate: string
  dateStamp: string
}): Promise<string> {
  const canonicalHeaders =
    `host:${params.host}\n` +
    `x-amz-content-sha256:${params.payloadHash}\n` +
    `x-amz-date:${params.amzDate}\n`
  const signedHeaders = 'host;x-amz-content-sha256;x-amz-date'
  const canonicalRequest = [
    params.method,
    params.path,
    '',
    canonicalHeaders,
    signedHeaders,
    params.payloadHash,
  ].join('\n')

  const scope = `${params.dateStamp}/${params.region}/s3/aws4_request`
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    params.amzDate,
    scope,
    await sha256Hex(new TextEncoder().encode(canonicalRequest)),
  ].join('\n')

  const kDate = await hmac(new TextEncoder().encode(`AWS4${params.secretAccessKey}`), params.dateStamp)
  const kRegion = await hmac(kDate, params.region)
  const kService = await hmac(kRegion, 's3')
  const kSigning = await hmac(kService, 'aws4_request')
  const signature = hex(await hmac(kSigning, stringToSign))

  return (
    `AWS4-HMAC-SHA256 Credential=${params.accessKeyId}/${scope}, ` +
    `SignedHeaders=${signedHeaders}, Signature=${signature}`
  )
}

/**
 * A {@link ExternalMediaStore} backed by an S3-compatible bucket.
 *
 * Only the three headers SigV4 needs are signed, which keeps the canonical
 * request small enough to audit by eye. `x-amz-content-sha256` carries the real
 * payload hash rather than `UNSIGNED-PAYLOAD`, so a truncated upload fails the
 * request instead of being stored.
 * @param config - endpoint, bucket and credentials.
 * @param fetchImpl - fetch to use; injectable for tests.
 * @returns the store.
 */
export function createR2MediaStore(
  config: R2Config,
  fetchImpl: typeof fetch = globalThis.fetch.bind(globalThis),
): ExternalMediaStore {
  const region = config.region ?? 'auto'
  const prefix = config.prefix ?? ''

  /**
   * Build the absolute URL and signed headers for one object.
   * @param method - the HTTP method.
   * @param key - the object key inside the bucket.
   * @param body - the payload, empty for a GET.
   * @param contentType - the payload's type, when uploading.
   * @returns what fetch needs.
   */
  const target = async (
    method: 'GET' | 'PUT',
    key: string,
    body: Uint8Array | null,
    contentType?: string,
  ): Promise<{ url: string; headers: Record<string, string> }> => {
    const base = new URL(config.endpoint)
    const path = `/${encodeURIComponent(config.bucket)}/${encodeKey(key)}`
    const url = `${base.origin}${path}`
    const { amzDate, dateStamp } = stamps(new Date())
    const payloadHash = await sha256Hex(body ?? new Uint8Array())
    const authorization = await signRequest({
      method,
      host: base.host,
      path,
      payloadHash,
      accessKeyId: config.accessKeyId,
      secretAccessKey: config.secretAccessKey,
      region,
      amzDate,
      dateStamp,
    })
    return {
      url,
      headers: {
        Authorization: authorization,
        'x-amz-content-sha256': payloadHash,
        'x-amz-date': amzDate,
        ...(contentType === undefined ? {} : { 'Content-Type': contentType }),
      },
    }
  }

  /**
   * Turn a failed response into an error that names the cause.
   *
   * S3-compatible services answer failures with an XML `<Code>` — a bare HTTP
   * status is nearly useless when the two likely causes (a wrong region and a
   * missing CORS rule) both surface as 403.
   * @param response - the failed response.
   * @param action - what was being attempted.
   * @returns the error to throw.
   */
  const describeFailure = async (response: Response, action: string): Promise<Error> => {
    let code = ''
    try {
      const text = await response.text()
      code = /<Code>([^<]+)<\/Code>/.exec(text)?.[1] ?? ''
    } catch {
      /* body already consumed or not XML; the status still says something */
    }
    const hint =
      response.status === 403
        ? code === 'SignatureDoesNotMatch'
          ? '（密钥或区域不匹配：区域要填桶端点里的那段，不能填 auto）'
          : '（多半是桶的 CORS 没放行本站来源，或令牌没有这个桶的写权限）'
        : ''
    return new Error(
      `${action}失败（HTTP ${response.status}${code === '' ? '' : ` ${code}`}）${hint}：` +
        `${config.endpoint} / ${config.bucket}`,
    )
  }

  return {
    async put(day: string, name: string, bytes: Uint8Array): Promise<string> {
      const key = `${prefix}${day}/${name}`
      const { url, headers } = await target('PUT', key, bytes, 'application/octet-stream')
      let response: Response
      try {
        response = await fetchImpl(url, { method: 'PUT', headers, body: bytes as unknown as BodyInit })
      } catch {
        // A rejected fetch here is almost always CORS, because a signed request
        // that left the browser would have produced a status instead.
        throw new Error(
          `连不上对象存储（浏览器拒绝了跨域请求）：请确认 ${config.endpoint} 的桶 ` +
            `${config.bucket} 已放行本站来源的 PUT/GET，且端点地址拼写正确。`,
        )
      }
      if (!response.ok) throw await describeFailure(response, '图片上传')
      return `${EXTERNAL_MEDIA_PREFIX}${day}/${name}`
    },

    async get(ref: string): Promise<Uint8Array> {
      const relative = ref.slice(EXTERNAL_MEDIA_PREFIX.length)
      const { url, headers } = await target('GET', `${prefix}${relative}`, null)
      let response: Response
      try {
        response = await fetchImpl(url, { method: 'GET', headers })
      } catch {
        throw new Error('连不上对象存储（跨域被拒或网络不通），图片暂时读不出来。')
      }
      if (!response.ok) throw await describeFailure(response, '图片读取')
      return new Uint8Array(await response.arrayBuffer())
    },
  }
}
