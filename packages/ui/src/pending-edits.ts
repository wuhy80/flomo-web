import { clearLocal, localDatabase, localTransaction, scopeRange } from './local-ciphertext.ts'
import type { CacheArea, FlomoVault, VaultChanges } from '@flomo/core'

/**
 * Local, encrypted edits are independent of the last authenticated GitHub snapshot.
 * Use one key per writer. Never acknowledge a newer revision written by another tab.
 */
export class PendingEdits {
  private readonly area: CacheArea
  private readonly prefix: string
  private readonly key: string
  private revision = 0
  private receipts = new Map<string, string>()
  ready: Promise<boolean> = Promise.resolve(true)

  constructor(area: CacheArea, scope: string) {
    this.area = area
    this.prefix = 'flomo-sim:pending:v1:' + encodeURIComponent(scope) + ':'
    this.key = this.prefix + crypto.randomUUID()
  }

  async hasStoredEdits(): Promise<boolean> {
    if (this.receipts.size || this.area.keys().some(key => key.startsWith(this.prefix))) return true
    const db = await localDatabase()
    if (!db) return false
    let count = 0
    await localTransaction(db, 'pending', 'readonly', store => {
      const request = store.count(scopeRange(this.prefix))
      request.onsuccess = () => { count = request.result }
    })
    return count > 0
  }

  private async entries() {
    const values = new Map<string, string>()
    for (const key of this.area.keys()) {
      if (!key.startsWith(this.prefix)) continue
      const data = this.area.getItem(key)
      if (data) values.set(key, data)
    }
    const db = await localDatabase()
    if (db) await localTransaction(db, 'pending', 'readonly', store => {
      const request = store.openCursor(scopeRange(this.prefix))
      request.onsuccess = () => {
        const cursor = request.result
        if (!cursor) return
        values.set(String(cursor.key), cursor.value)
        cursor.continue()
      }
    })
    return values
  }

  async restore(vault: FlomoVault): Promise<boolean> {
    const revision = ++this.revision
    const receipts = new Map<string, string>()
    let complete = true
    let entries: Map<string, string>
    try { entries = await this.entries() } catch { return false }
    for (const [key, data] of entries) {
      try {
        const changes: VaultChanges = JSON.parse(await vault.openDraft(key, data))
        if (revision !== this.revision) return false
        vault.applyChanges(changes)
        receipts.set(key, data)
      } catch {
        // Preserve damaged ciphertext or a different vault's edits for recovery.
        complete = false
      }
    }
    if (revision !== this.revision) return false
    this.receipts = receipts
    // Migrate only validated receipts. Keep the original writer key so another
    // tab can still acknowledge exactly this revision after a cold offline open.
    const legacy = [...receipts].filter(([key, data]) => this.area.getItem(key) === data)
    const db = legacy.length ? await localDatabase() : null
    if (db && revision === this.revision) {
      try {
        await localTransaction(db, 'pending', 'readwrite', store => {
          for (const [key, data] of legacy) {
            const existing = store.get(key)
            existing.onsuccess = () => {
              if (existing.result === undefined && this.area.getItem(key) === data) store.put(data, key)
            }
          }
        })
        for (const [key, data] of legacy) if (this.area.getItem(key) === data) this.area.removeItem(key)
      } catch { /* LocalStorage remains the fallback until a later write. */ }
    }
    return complete
  }

  /** Publish and retire prior copies in the same transaction. Comparing the
   * ciphertext prevents one tab from deleting another tab's newer work. */
  private async replace(data: string | null, revision: number) {
    const db = await localDatabase()
    if (revision !== this.revision) return false
    const previous = this.receipts
    if (db) {
      await localTransaction(db, 'pending', 'readwrite', store => {
        for (const [key, old] of previous) {
          if (data && key === this.key) continue
          const request = store.get(key)
          request.onsuccess = () => { if (request.result === old) store.delete(key) }
        }
        if (data) store.put(data, this.key)
      })
    } else if (data) {
      this.area.setItem(this.key, data)
      if (this.area.getItem(this.key) !== data) return false
    }
    // Retire localStorage v1 copies only after the IDB transaction committed.
    for (const [key, old] of previous) {
      if (this.area.getItem(key) === old) this.area.removeItem(key)
    }
    this.receipts = data ? new Map([[this.key, data]]) : new Map()
    return true
  }

  persist(vault: FlomoVault): Promise<boolean> {
    const revision = ++this.revision
    const earlier = this.ready
    const body = vault.hasPendingWrites ? vault.pendingChanges() : null
    this.ready = earlier.then(async () => {
      if (revision !== this.revision) return false
      if (!body && !this.receipts.size) return true
      const data = body && await vault.sealDraft(this.key, JSON.stringify(body))
      return this.replace(data, revision)
    }).catch(() => false)
    return this.ready
  }

  clear() {
    this.revision++
    this.receipts.clear()
    void clearLocal('pending', this.prefix).catch(() => {})
    for (const key of this.area.keys()) if (key.startsWith(this.prefix)) this.area.removeItem(key)
  }
}
