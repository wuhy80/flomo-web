import { acceptIndex, needsIndex, type IndexedBody, type Memo } from '@flomo/core'
import type { GitHubVaultSession } from '@flomo/ui'

/** At most one bounded batch in flight. Queries can always compute missing
 * entries immediately, including when a worker isn't available offline. */
export function backgroundIndex(session: GitHubVaultSession) {
  let worker: Worker | undefined
  let memos: readonly Memo[] = []
  let batch: { memo: Memo; source: string }[] = []
  let next = 0
  let failed = false

  function stop() {
    worker?.terminate()
    worker = undefined
    batch = []
    memos = []
  }
  function pump() {
    if (batch.length || failed) return
    let bytes = 0
    while (next < memos.length && batch.length < 64 && bytes < 128_000) {
      const memo = memos[next++]!
      if (!needsIndex(memo)) continue
      batch.push({ memo, source: memo.content })
      bytes += memo.content.length * 2
    }
    if (!batch.length) return
    try {
      if (!worker) {
        const current = worker = new Worker(new URL('./memo-index.worker.ts', import.meta.url), { type: 'module' })
        current.onmessage = ({ data }: MessageEvent<IndexedBody[]>) => {
          if (worker !== current) return
          data.forEach((result, i) => {
            const row = batch[i]!
            acceptIndex(row.memo, row.source, result)
          })
          batch = []
          pump()
        }
        current.onerror = () => {
          if (worker === current) { failed = true; stop() }
        }
      }
      worker.postMessage(batch.map(item => item.source))
    } catch { failed = true; stop() }
  }
  const update = () => {
    const snapshot = session.getSnapshot()
    if (snapshot.status !== 'unlocked' || !snapshot.memos.length) return stop()
    if (failed || snapshot.memos === memos) return
    memos = snapshot.memos
    next = 0
    pump()
  }
  const unsubscribe = session.subscribe(update)
  update()
  return () => { unsubscribe(); stop() }
}
