import type { FlomoVault } from '@flomo/core'
import { clearLocal, localDatabase, localTransaction, scopeRange } from './local-ciphertext.ts'

/** Unlike the image cache, pending attachments are never evicted to make space.
 * The final ref is random. Bind it to the encrypted payload using the same slot
 * envelope as pending text edits. Read at most one image at a time on reconnect. */
export class PendingImages {
  private readonly prefix: string
  private refs = new Set<string>()
  private sending?: Promise<void>
  private generation = 0

  constructor(scope: string) {
    this.prefix = 'flomo-sim:attachment:v1:' + encodeURIComponent(scope) + ':'
  }

  get count() { return this.refs.size }

  private async storedRefs() {
    const db = await localDatabase()
    const refs: string[] = []
    if (db) await localTransaction(db, 'attachments', 'readonly', store => {
      const keys = store.getAllKeys(scopeRange(this.prefix))
      keys.onsuccess = () => {
        for (const name of keys.result) refs.push(String(name).slice(this.prefix.length))
      }
    })
    return refs
  }

  async hasStored() { return this.refs.size > 0 || (await this.storedRefs()).length > 0 }

  async restore() {
    const generation = this.generation
    const refs = await this.storedRefs()
    if (generation === this.generation) for (const ref of refs) this.refs.add(ref)
  }

  async put(vault: FlomoVault, ref: string, payload: Uint8Array) {
    const generation = this.generation
    const db = await localDatabase()
    if (!db) throw Error('离线图片需要浏览器存储空间，请联网后重新插入。')
    const key = this.prefix + ref
    const sealed = await vault.sealDraft(key, new TextDecoder().decode(payload))
    if (generation !== this.generation) throw Error('笔记库已关闭。')
    await localTransaction(db, 'attachments', 'readwrite', store => store.add(sealed, key))
    if (generation !== this.generation) throw Error('笔记库已关闭。')
    this.refs.add(ref)
  }

  async read(vault: FlomoVault, ref: string) {
    if (!this.refs.has(ref)) return
    const db = await localDatabase()
    if (!db) throw Error('暂时无法读取待同步图片。')
    const key = this.prefix + ref
    let entry: string | undefined
    await localTransaction(db, 'attachments', 'readonly', store => {
      const request = store.get(key)
      request.onsuccess = () => { entry = request.result }
    })
    if (!entry) return // Already confirmed by another tab.
    return new TextEncoder().encode(await vault.openDraft(key, entry))
  }

  flush(vault: FlomoVault, cache: (ref: string, payload: Uint8Array) => Promise<void>) {
    if (this.sending) return this.sending
    const generation = this.generation
    const active = () => generation === this.generation
    const run = async () => {
      const db = await localDatabase()
      if (!db && this.refs.size) throw Error('暂时无法读取待同步图片。')
      for (const ref of this.refs) {
        const payload = await this.read(vault, ref)
        if (!active()) return
        if (payload) {
          if (await vault.uploadAttachment(ref, payload) !== ref) throw Error('图片存储地址已变化，请检查配置。')
          if (!active()) return
          await cache(ref, payload)
          if (!active()) return
          await localTransaction(db!, 'attachments', 'readwrite', store => store.delete(this.prefix + ref))
        } else {
          // Another tab could have finished this upload. Do not publish a
          // reference without checking that the remote image really exists.
          const { bytes } = await vault.readStoredPayload(ref)
          await vault.openImagePayload(bytes)
        }
        if (!active()) return
        this.refs.delete(ref)
      }
    }
    this.sending = run().finally(() => { if (active()) this.sending = undefined })
    return this.sending
  }

  close() {
    this.generation++
    this.refs.clear()
    this.sending = undefined
  }

  clear() {
    this.close()
    void clearLocal('attachments', this.prefix).catch(() => {})
  }
}
