/**
 * Private local data that must outlive a replaced GitHub snapshot. Only random
 * keys and encrypted values are stored here. The database is shared by tabs.
 */
export type LocalStore = 'pending' | 'history' | 'attachments'
let connection: Promise<IDBDatabase | null> | undefined

export function localDatabase() {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null)
  return connection ??= new Promise<IDBDatabase | null>(resolve => {
    let failed = false
    const unavailable = () => { failed = true; resolve(null) }
    try {
      const request = indexedDB.open('flomo-sim-local', 2)
      request.onerror = request.onblocked = unavailable
      request.onupgradeneeded = () => {
        for (const name of ['pending', 'history', 'attachments']) {
          if (!request.result.objectStoreNames.contains(name)) request.result.createObjectStore(name)
        }
      }
      request.onsuccess = () => {
        const db = request.result
        if (failed) return db.close()
        db.onversionchange = () => { db.close(); connection = undefined }
        resolve(db)
      }
    } catch { unavailable() }
  })
}

export const scopeRange = (prefix: string) => IDBKeyRange.bound(prefix, prefix + '\uffff')

export function localTransaction(db: IDBDatabase, name: LocalStore, mode: IDBTransactionMode,
  perform: (store: IDBObjectStore) => void) {
  return new Promise<void>((resolve, reject) => {
    const transaction = db.transaction(name, mode)
    transaction.oncomplete = () => resolve()
    transaction.onabort = () => reject(transaction.error)
    try { perform(transaction.objectStore(name)) }
    catch (error) { transaction.abort(); reject(error) }
  })
}

export async function clearLocal(name: LocalStore, prefix: string) {
  const db = await localDatabase()
  if (db) await localTransaction(db, name, 'readwrite', store => store.delete(scopeRange(prefix)))
}
