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

  hasStoredEdits(): boolean {
    return this.area.keys().some(key => key.startsWith(this.prefix))
  }

  async restore(vault: FlomoVault): Promise<boolean> {
    const revision = ++this.revision
    const receipts = new Map<string, string>()
    let complete = true
    for (const key of this.area.keys()) {
      if (!key.startsWith(this.prefix)) continue
      const data = this.area.getItem(key)
      if (!data) continue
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
    if (revision === this.revision) this.receipts = receipts
    return complete
  }

  private retire() {
    for (const [key, data] of this.receipts) {
      if (this.area.getItem(key) === data) this.area.removeItem(key)
    }
    this.receipts.clear()
  }

  persist(vault: FlomoVault): Promise<boolean> {
    const revision = ++this.revision
    this.ready = (async () => {
      try {
        if (!vault.hasPendingWrites) {
          this.retire()
          return true
        }
        const data = await vault.sealDraft(this.key, JSON.stringify(vault.pendingChanges()))
        if (revision !== this.revision) return false
        this.area.setItem(this.key, data)
        if (this.area.getItem(this.key) !== data) return false
        this.retire()
        this.receipts.set(this.key, data)
        return true
      } catch {
        return false
      }
    })()
    return this.ready
  }

  clear() {
    this.revision++
    this.receipts.clear()
    for (const key of this.area.keys()) if (key.startsWith(this.prefix)) this.area.removeItem(key)
  }
}
