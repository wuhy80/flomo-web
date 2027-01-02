import type { FlomoVault } from '@flomo/core'
import type { Revision } from './editor-drafts.ts'
import { localTransaction } from './local-ciphertext.ts'

export interface VersionInfo {
  id: string
  time: number
  key?: string
  size?: number
  // Legacy localStorage keeps all bodies inside one encrypted document.
  text?: string
}
type RecordRef = Omit<Revision, 'text'> & { key: string; size: number }
export type HistoryChange =
  | { kind: 'read'; id?: string }
  | { kind: 'clear'; id: string }
  | { kind: 'migrate'; entries: Revision[] }
  | { kind: 'add'; entry: Revision; automatic: boolean }

export const versionLimit = 50
export const archiveBudget = 20_000_000

/** Only read bodies for the selected note. Both the index and individual
 * revisions are authenticated ciphertext, scoped to this vault. */
export class HistoryArchive {
  private readonly key: string
  private readonly db: IDBDatabase
  private readonly vault: Pick<FlomoVault, 'openDraft' | 'sealDraft'>
  private records: RecordRef[] = []

  constructor(db: IDBDatabase, prefix: string, vault: HistoryArchive['vault']) {
    this.db = db
    this.vault = vault
    this.key = prefix + 'archive'
  }

  usage() {
    return { used: this.records.reduce((sum, ref) => sum + ref.size, 0), limit: archiveBudget }
  }

  history(id: string): VersionInfo[] {
    return this.records.filter(r => r.id === id)
  }

  async versionText(item: VersionInfo): Promise<string> {
    const ref = this.records.find(r => r.id === item.id && r.key === item.key)
    if (!ref) throw Error('该版本已被清理，请重新选择。')
    return this.body(ref)
  }

  private async read(key: string) {
    let value: string | undefined
    await localTransaction(this.db, 'history', 'readonly', store => {
      const request = store.get(key)
      request.onsuccess = () => { value = request.result }
    })
    return value
  }

  private async body(ref: RecordRef) {
    const data = await this.read(ref.key)
    if (!data) throw Error('历史版本已不存在。')
    return this.vault.openDraft(ref.key, data)
  }

  async run(change: HistoryChange, active: () => boolean) {
    for (let retry = 0; retry < 5 && active(); retry++) {
      const before = await this.read(this.key)
      const old: RecordRef[] = before ? JSON.parse(await this.vault.openDraft(this.key, before)) : []
      const fresh = new Map<string, string>()
      const list = old.filter(r => change.kind !== 'clear' || r.id !== change.id)
      const add = ({ id, time, text }: Revision) => {
        const key = this.key + ':' + crypto.randomUUID()
        const size = new TextEncoder().encode(text).length
        if (size > archiveBudget) throw Error('Version too large')
        fresh.set(key, text)
        list.unshift({ id, time, key, size })
      }
      if (change.kind === 'add') {
        const { entry, automatic } = change
        const last = old.find(r => r.id === entry.id)
        if (!last || (!(automatic && entry.time - last.time < 60000) && await this.body(last) !== entry.text)) add(entry)
      } else if (change.kind === 'migrate') {
        for (const entry of [...change.entries].reverse()) {
          if (!old.some(r => r.id === entry.id && r.time === entry.time)) add(entry)
        }
      }
      const counts = new Map<string, number>()
      let total = 0
      const refs = list.sort((a, b) => b.time - a.time).filter(ref => {
        const count = counts.get(ref.id) ?? 0
        if (count >= versionLimit || total + ref.size > archiveBudget) return false
        counts.set(ref.id, count + 1)
        total += ref.size
        return true
      })
      const keep = new Set(refs.map(r => r.key))
      const remove = old.filter(r => !keep.has(r.key))
      const writes = await Promise.all(refs.filter(r => fresh.has(r.key)).map(async ({ key }) =>
        [key, await this.vault.sealDraft(key, fresh.get(key)!)] as const))
      if (!active()) return false
      if (writes.length || remove.length) {
        const index = await this.vault.sealDraft(this.key, JSON.stringify(refs))
        // Check the index in the same transaction as all inserts and evictions.
        // A concurrent tab changing it forces a reload before retrying.
        let committed = false
        await localTransaction(this.db, 'history', 'readwrite', store => {
          const check = store.get(this.key)
          check.onsuccess = () => {
            if (check.result !== before || !active()) return
            for (const ref of remove) store.delete(ref.key)
            for (const [key, value] of writes) store.put(value, key)
            store.put(index, this.key)
            committed = true
          }
        })
        if (!committed) continue
      }
      if (!active()) return false
      this.records = refs
      return true
    }
    throw Error('Concurrent updates to version history')
  }
}
