/** Daily editions are encrypted for the unlocked reader. Only the public key
 * is used for delivery. The private key travels sealed under the vault key. */
import { base64ToBytes, bytesToBase64, importVaultKey, isSealed, open, randomBytes, seal } from './crypto.ts'
import { parseLesson, validLessonDay, type Lesson } from './learning.ts'
import type { FlomoVault } from './vault.ts'

export const CHANNEL_FILE = 'learning/channel.json'
export const CHANNEL_FORMAT = 'flomo-delivery/v1'
const rsa = { name: 'RSA-OAEP', hash: 'SHA-256' }
const maxEnvelope = 950_000 // GitHub Contents returns inline data up to 1 MB.
type KeyStore = Pick<FlomoVault, 'sealDraft' | 'openDraft'>
export interface Channel {
  format: typeof CHANNEL_FORMAT
  id: string
  pending: string[]
  receiver?: { publicKey: string; sealedKey: string }
}

export function parseChannel(text: string): Channel {
  const c = JSON.parse(text)
  if (c?.format !== CHANNEL_FORMAT || typeof c.id !== 'string' || !/^[a-f0-9-]{36}$/.test(c.id) ||
    !Array.isArray(c.pending) || c.pending.some((x: unknown) => typeof x !== 'string' || !validLessonDay(x)) ||
    new Set(c.pending).size !== c.pending.length ||
    (c.receiver === undefined ? c.pending.length > 0 :
      typeof c.receiver?.publicKey !== 'string' || typeof c.receiver?.sealedKey !== 'string')) {
    throw new Error('每日认知投递配置无效')
  }
  return c
}

function slot(id: string, key: string) {
  return CHANNEL_FORMAT + '/' + id + '/' + key
}

export async function registerReader(channel: Channel, vault: KeyStore): Promise<Channel> {
  if (channel.receiver) throw new Error('已有收件密钥')
  const pair = await crypto.subtle.generateKey({
    ...rsa, modulusLength: 3072, publicExponent: new Uint8Array([1, 0, 1]),
  }, true, ['encrypt', 'decrypt'])
  const publicKey = bytesToBase64(new Uint8Array(await crypto.subtle.exportKey('spki', pair.publicKey)))
  const privateKey = new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey))
  const sealedKey = await vault.sealDraft(slot(channel.id, publicKey), bytesToBase64(privateKey))
  return { ...channel, receiver: { publicKey, sealedKey } }
}

export async function readerKey(channel: Channel, vault: KeyStore) {
  if (!channel.receiver) throw new Error('等待网页初始化')
  const { publicKey, sealedKey } = channel.receiver
  const key = await vault.openDraft(slot(channel.id, publicKey), sealedKey)
  return crypto.subtle.importKey('pkcs8', base64ToBytes(key) as BufferSource, rsa, false, ['decrypt'])
}

export async function encryptEdition(channel: Channel, lesson: Lesson) {
  if (!channel.receiver) throw new Error('请先打开网页并解锁保险库')
  const key = await crypto.subtle.importKey('spki', base64ToBytes(channel.receiver.publicKey) as BufferSource,
    rsa, false, ['encrypt'])
  if ((key.algorithm as RsaKeyAlgorithm).modulusLength < 3072) throw new Error('公钥不符合要求')
  const bytes = randomBytes(32)
  const wrapped = await crypto.subtle.encrypt(rsa, key, bytes as BufferSource)
  const payload = await seal(await importVaultKey(bytes), JSON.stringify({ id: channel.id, lesson }))
  const text = JSON.stringify({ v: 1, wrapped: bytesToBase64(new Uint8Array(wrapped)), ...payload })
  if (text.length > maxEnvelope) throw new Error('本期图片过大，请压缩后投递')
  return text
}

export async function decryptEdition(text: string, key: CryptoKey, id: string, day: string) {
  if (text.length > maxEnvelope) throw new Error('投递文件过大')
  const payload = JSON.parse(text)
  const token = payload?.wrapped
  if (payload?.v !== 1 || typeof token !== 'string' || !isSealed(payload)) throw new Error('格式无效')
  const wrapped = base64ToBytes(token)
  const bytes = await crypto.subtle.decrypt(rsa, key, wrapped as BufferSource)
  const data = JSON.parse(await open(await importVaultKey(new Uint8Array(bytes)), payload))
  if (data?.id !== id || data.lesson?.date !== day) throw new Error('文章日期或来源不符')
  return parseLesson(JSON.stringify(data.lesson))
}
