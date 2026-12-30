import type { CacheArea, GitHubFile, VaultFiles } from '@flomo/core'

/** No passwords, derived keys, plaintext, or unencrypted media belong in this database. */
export interface CachedVault {
  header: GitHubFile
  files?: VaultFiles
  syncedAt: number | null
}

type Manifest = Omit<CachedVault, 'files'> & {
  shas?: Record<string, string>
  todo?: GitHubFile | null
  tags?: GitHubFile | null
}
const stores = ['manifests', 'months', 'images', 'usage']
const imageBudget = 64 * 1024 * 1024
const monthPattern = /^\d{4}-\d{2}$/

function connect(): Promise<IDBDatabase | null> {
  return new Promise(resolve => {
    let stopped = false
    const fail = () => { stopped = true; resolve(null) }
    try {
      const request = indexedDB.open('flomo-sim-ciphertext', 1)
      request.onupgradeneeded = () => {
        for (const name of stores) request.result.createObjectStore(name)
      }
      request.onblocked = request.onerror = fail
      request.onsuccess = () => {
        const db = request.result
        if (stopped) return db.close()
        db.onversionchange = () => db.close()
        resolve(db)
      }
    } catch { fail() }
  })
}

/** Resolve only after commit. A request succeeding does not guarantee quota was available. */
function transaction(db: IDBDatabase, names: string[], mode: IDBTransactionMode,
  run: (store: (name: string) => IDBObjectStore) => void) {
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(names, mode)
    tx.oncomplete = () => resolve()
    tx.onabort = () => reject(tx.error)
    try { run(name => tx.objectStore(name)) } catch (error) { tx.abort(); reject(error) }
  })
}

function validFile(file: GitHubFile | null | undefined): file is GitHubFile {
  return !!file && typeof file.text === 'string' && typeof file.sha === 'string'
}

function validFiles(files: VaultFiles) {
  return files.months && Object.entries(files.months).every(([month, file]) =>
    monthPattern.test(month) && validFile(file)) &&
    (files.todo === null || validFile(files.todo)) && (files.tags === null || validFile(files.tags))
}

export class VaultCache {
  private readonly area: CacheArea
  private readonly scope: string
  private readonly legacy?: string
  private readonly fallback: string
  private database?: Promise<IDBDatabase | null>
  private generation = 0

  constructor(area: CacheArea, repository: string, branch?: string) {
    this.area = area
    this.scope = repository + '@' + (branch ?? '')
    // V1 used "default" for an omitted ref. An explicitly named default
    // branch cannot safely claim that same namespace.
    if (branch !== 'default') this.legacy = 'flomo-sim:cache:v1:' + repository + '@' + (branch ?? 'default') + ':'
    this.fallback = 'flomo-sim:cache:v2:' + this.scope
  }

  private db() { return this.database ??= connect() }
  private range() { return IDBKeyRange.bound([this.scope], [this.scope, []]) }

  private local<T>(key: string): T | null {
    try { return JSON.parse(this.area.getItem(key) ?? 'null') } catch { return null }
  }

  private readLegacy(): CachedVault | null {
    if (!this.legacy) return null
    const file = (path: string) => this.local<GitHubFile>(this.legacy + 'file:' + path)
    const header = file('vault.json')
    if (!validFile(header)) return null
    const result: CachedVault = { header, syncedAt: null }
    const dir = this.local<{ name: string }[]>(this.legacy + 'dir:data')
    if (!Array.isArray(dir)) return result
    const months: VaultFiles['months'] = {}
    for (const entry of dir) {
      if (!/^\d{4}-\d{2}\.json$/.test(entry?.name)) continue
      const value = file('data/' + entry.name)
      if (!validFile(value)) return result
      months[entry.name.slice(0, 7)] = value
    }
    const files = { months, todo: file('todo.json'), tags: file('tags.json') }
    if (validFiles(files)) result.files = files
    return result
  }

  async read(): Promise<CachedVault | null> {
    const local = this.local<CachedVault>(this.fallback)
    if (validFile(local?.header) && (!local?.files || validFiles(local.files))) return local
    try {
      const db = await this.db()
      if (db) {
        let manifest: Manifest | undefined
        const months: VaultFiles['months'] = {}
        await transaction(db, ['manifests', 'months'], 'readonly', store => {
          const meta = store('manifests').get(this.scope)
          meta.onsuccess = () => { manifest = meta.result }
          const all = store('months').getAll(this.range())
          all.onsuccess = () => {
            for (const entry of all.result) {
              if (monthPattern.test(entry?.month)) months[entry.month] = entry.file
            }
          }
        })
        if (manifest && validFile(manifest.header)) {
          const { header, syncedAt, shas, todo, tags } = manifest
          const files = { months, todo: todo ?? null, tags: tags ?? null }
          if (shas && todo !== undefined && tags !== undefined && validFiles(files) &&
              Object.keys(shas).length === Object.keys(months).length &&
              Object.entries(shas).every(([month, sha]) => months[month]?.sha === sha)) {
            return { header, syncedAt, files }
          }
          return { header, syncedAt: null }
        }
      }
    } catch { /* Try the previous format below. */ }
    return this.readLegacy()
  }

  private removeLegacy() {
    if (!this.legacy) return
    for (const key of this.area.keys()) if (key.startsWith(this.legacy)) this.area.removeItem(key)
  }

  /** The manifest and changed shards become visible together. A failed sync never enters here. */
  async save(snapshot: CachedVault, repair = false): Promise<void> {
    const { header, files, syncedAt } = snapshot
    const generation = this.generation
    try {
      const db = await this.db()
      if (generation !== this.generation) return
      if (db) {
        await transaction(db, ['manifests', 'months'], 'readwrite', store => {
          const meta = store('manifests')
          const months = store('months')
          const request = meta.get(this.scope)
          request.onsuccess = () => {
            const previous: Manifest | undefined = request.result
            const next: Manifest = { header, syncedAt }
            if (repair || !files) months.delete(this.range())
            if (files) {
              const old = repair ? {} : previous?.shas ?? {}
              next.shas = {}
              next.todo = files.todo
              next.tags = files.tags
              for (const [month, file] of Object.entries(files.months)) {
                next.shas[month] = file.sha
                if (!file.sha || file.sha !== old[month]) {
                  months.put({ month, file }, [this.scope, month])
                }
              }
              for (const month of Object.keys(old)) {
                if (!files.months[month]) months.delete([this.scope, month])
              }
            }
            meta.put(next, this.scope)
          }
        })
        this.area.removeItem(this.fallback)
        if (files) this.removeLegacy()
        return
      }
    } catch { /* Blocked or out of space. Keep the last good copy until replacement succeeds. */ }
    if (generation !== this.generation) return
    try {
      const json = JSON.stringify(snapshot)
      this.area.setItem(this.fallback, json)
      if (files && this.area.getItem(this.fallback) === json) this.removeLegacy()
    } catch { /* No writable cache. The online vault remains usable. */ }
  }

  /** A PUT only changes its own file. Another tab may have saved a different month
   * since this one opened. Never write a whole stale snapshot back on autosave. */
  async written(header: GitHubFile, path: string, file: GitHubFile) {
    const month = /^data\/(\d{4}-\d{2})\.json$/.exec(path)?.[1]
    const field = path === 'todo.json' ? 'todo' : path === 'tags.json' ? 'tags' : null
    if (!month && !field) return
    const generation = this.generation
    try {
      const db = await this.db()
      if (generation !== this.generation) return
      const local = this.local<CachedVault>(this.fallback)
      if (local) {
        if (local.header.text !== header.text || !local.files) return
        if (field) local.files[field] = file
        if (month) local.files.months[month] = file
        this.area.setItem(this.fallback, JSON.stringify(local))
        return
      }
      if (!db) return
      await transaction(db, ['manifests', 'months'], 'readwrite', store => {
        const meta = store('manifests')
        const request = meta.get(this.scope)
        request.onsuccess = () => {
          const previous: Manifest | undefined = request.result
          if (!previous?.shas || previous.header.text !== header.text) return
          if (field) previous[field] = file
          if (month) {
            previous.shas[month] = file.sha
            store('months').put({ month, file }, [this.scope, month])
          }
          meta.put(previous, this.scope)
        }
      })
    } catch { /* The next online check repairs a missed update. */ }
  }

  async image(ref: string): Promise<Uint8Array | null> {
    try {
      const db = await this.db()
      if (!db) return null
      let data: Uint8Array | null = null
      await transaction(db, ['images', 'usage'], 'readwrite', store => {
        const key = [this.scope, ref]
        const get = store('images').get(key)
        get.onsuccess = () => {
          if (!(get.result instanceof Uint8Array)) return
          data = get.result
          store('usage').put({ time: Date.now(), size: data.byteLength, ref }, key)
        }
      })
      return data
    } catch { return null }
  }

  /** Keep the LRU index small so eviction doesn't have to read all the image bodies. */
  async putImage(ref: string, payload: Uint8Array | null) {
    const generation = this.generation
    try {
      const db = await this.db()
      if (!db || generation !== this.generation) return
      await transaction(db, ['images', 'usage'], 'readwrite', store => {
        const images = store('images')
        const usage = store('usage')
        const drop = (name: string) => {
          images.delete([this.scope, name])
          usage.delete([this.scope, name])
        }
        if (!payload || payload.byteLength > imageBudget) return drop(ref)
        const entries = usage.getAll(this.range())
        entries.onsuccess = () => {
          let size = payload.byteLength
          const items: { ref: string; size: number; time: number }[] = entries.result
          for (const item of items.sort((a, b) => b.time - a.time)) {
            if (item.ref === ref) continue
            size += item.size
            if (size > imageBudget) drop(item.ref)
          }
          images.put(payload, [this.scope, ref])
          usage.put({ time: Date.now(), size: payload.byteLength, ref }, [this.scope, ref])
        }
      })
    } catch { /* An image cache miss is always recoverable from the media store. */ }
  }

  async clear() {
    this.generation++
    try {
      this.area.removeItem(this.fallback)
      this.removeLegacy()
      const db = await this.db()
      if (db) await transaction(db, stores, 'readwrite', store => {
        store('manifests').delete(this.scope)
        for (const name of ['months', 'images', 'usage']) store(name).delete(this.range())
      })
    } catch { /* Storage may already be inaccessible. */ }
  }

  close() {
    void this.database?.then(db => db?.close())
    this.database = undefined
  }
}
