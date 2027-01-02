import { EXTERNAL_MEDIA_PREFIX, isExternalMediaRef, type ExternalMediaStore } from './r2.ts'
import { storedImage } from './archive.ts'

/** A dedicated CAM sub-account scoped to one bucket and directory. */
export interface CosConfig {
  bucket: string
  region: string
  prefix: string
  secretId: string
  secretKey: string
}

export function cosConfig(input: CosConfig): CosConfig {
  const bucket = input.bucket.trim()
  const region = input.region.trim()
  const prefix = input.prefix.trim().replace(/\/$/, '')
  const secretId = input.secretId.trim()
  const secretKey = input.secretKey.trim()
  if (!/^[a-z0-9][a-z0-9-]*-\d{5,20}$/.test(bucket) || bucket.length > 63) {
    throw Error('请填写完整桶名，包含末尾的数字 APPID。')
  }
  if (!/^[a-z]{2}-[a-z0-9]+(?:-[a-z0-9]+)*$/.test(region) || region.length > 48) {
    throw Error('请填写地域代码，例如 ap-guangzhou。')
  }
  if (!/^[\w-]+(?:\/[\w-]+)*$/.test(prefix) || prefix.length > 160) {
    throw Error('目录可用字母、数字、下划线和短横线，用 / 分隔。')
  }
  if (!/^[\w-]+$/.test(secretId) || !secretKey || /\s/.test(secretKey)) {
    throw Error('请填写专用子账号的 SecretId 和 SecretKey。')
  }
  return { bucket, region, prefix: prefix + '/', secretId, secretKey }
}

const utf8 = (text: string) => new TextEncoder().encode(text)
function hex(buf: ArrayBuffer) {
  return Array.from(new Uint8Array(buf), v => v.toString(16).padStart(2, '0')).join('')
}

// COS V5 requires HMAC-SHA1 and a hex string (not binary) for the second key.
// https://cloud.tencent.com/document/product/436/7778
async function hmac(key: string, text: string) {
  const cryptoKey = await crypto.subtle.importKey('raw', utf8(key),
    { name: 'HMAC', hash: 'SHA-1' }, false, ['sign'])
  return hex(await crypto.subtle.sign('HMAC', cryptoKey, utf8(text)))
}

async function authorization(config: CosConfig, url: URL, method: 'GET' | 'PUT', time: number) {
  const window = (time - 30) + ';' + (time + 270)
  // Cross-origin fetch supplies Origin itself. Bind browser signatures to
  // that header as well as the method, host and object path.
  const origin = globalThis.location?.origin
  const headers = origin ? 'host;origin' : 'host'
  const signed = 'host=' + url.host + (origin ? '&origin=' + encodeURIComponent(origin) : '')
  const canonical = [method.toLowerCase(), url.pathname, '', signed, ''].join('\n')
  const digest = hex(await crypto.subtle.digest('SHA-1', utf8(canonical)))
  const key = await hmac(config.secretKey, window)
  const signature = await hmac(key, ['sha1', window, digest, ''].join('\n'))
  return ['q-sign-algorithm=sha1', 'q-ak=' + config.secretId, 'q-sign-time=' + window, 'q-key-time=' + window,
    'q-header-list=' + headers, 'q-url-param-list=', 'q-signature=' + signature].join('&')
}

export interface CosMediaStore extends ExternalMediaStore {
  check(): Promise<void>
}

/** Keep the existing portable r2/ ref format. Never accept a user-supplied
 * origin, follow redirects or put authorization in a URL. */
export function createCosMediaStore(input: CosConfig, fetchImpl = fetch, now = Date.now): CosMediaStore {
  const config = cosConfig(input)
  const base = 'https://' + config.bucket + '.cos.' + config.region + '.myqcloud.com/' + config.prefix
  const request = async (path: string, bytes?: Uint8Array, anonymous = false) => {
    const url = new URL(base + path)
    const method = bytes ? 'PUT' : 'GET'
    const headers = new Headers()
    if (bytes) headers.set('Content-Type', 'application/octet-stream')
    if (!anonymous) headers.set('Authorization', await authorization(config, url, method, Math.floor(now() / 1000)))
    let response: Response
    try {
      response = await fetchImpl(url.href, { method, headers, body: bytes as BodyInit | undefined, credentials: 'omit',
        mode: 'cors', redirect: 'error', referrerPolicy: 'origin', cache: 'no-store', signal: AbortSignal.timeout(60_000) })
    } catch {
      if (anonymous) throw Error('无法确认私有访问。请检查 COS 的跨域规则是否允许本站读取 GET 响应。')
      throw new TypeError('COS 网络请求失败，请检查网络、地域、防盗链和跨域设置。')
    }
    if (!anonymous && !response.ok) {
      const hint = response.status === 403 ? '请核对专用密钥、读写权限、防盗链和设备时间。'
        : response.status === 404 ? '请核对桶名、地域、目录及文件。' : '请稍后重试。'
      throw Error('COS ' + (bytes ? '写入' : '读取') + '失败（HTTP ' + response.status + '）。' + hint)
    }
    return response
  }
  const key = (ref: string) => {
    if (!isExternalMediaRef(ref) || !storedImage(ref) || ref.endsWith('/.')) throw Error('对象存储图片路径无效。')
    return ref.slice(EXTERNAL_MEDIA_PREFIX.length)
  }
  return {
    async put(day, name, bytes) {
      const ref = EXTERNAL_MEDIA_PREFIX + day + '/' + name
      await request(key(ref), bytes)
      return ref
    },
    async get(ref) {
      return new Uint8Array(await (await request(key(ref))).arrayBuffer())
    },
    async check() {
      // Reserve a single tiny object per prefix. No listing or delete grant.
      const path = '.flomo-connection-check'
      const sample = crypto.getRandomValues(new Uint8Array(32))
      await request(path, sample)
      const read = new Uint8Array(await (await request(path)).arrayBuffer())
      if (read.length !== sample.length || !sample.every((v, i) => read[i] === v)) {
        throw Error('COS 读回的数据与写入内容不一致。')
      }
      const unsigned = await request(path, undefined, true)
      if (unsigned.ok) throw Error('测试文件可被公开读取。请将存储桶设为私有读写，并移除公共读取授权。')
      if (unsigned.status !== 403) throw Error('未确认匿名访问被拒绝，请检查桶权限和跨域设置。')
    },
  }
}
