import { dayOf } from '@flomo/core'
import type { Memo } from '@flomo/core'

export const MIN_PAGE_SIZE = 10
export const PAGE_SIZES = [MIN_PAGE_SIZE, 20, 50, 100]
const SIZE_KEY = 'flomo-sim:feed-page-size:v1'

export function loadPageSize(): number {
  try {
    const size = Number(globalThis.localStorage?.getItem(SIZE_KEY))
    if (PAGE_SIZES.includes(size)) return size
  } catch {
    // Storage is optional, including in embedded panels.
  }
  return 20
}

export function savePageSize(size: number): void {
  try {
    globalThis.localStorage?.setItem(SIZE_KEY, String(size))
  } catch {
    // The current session still uses the selected page size.
  }
}

export function readPage(raw: string | null): number {
  const page = Number(raw)
  return Number.isSafeInteger(page) && page > 0 ? page : 1
}

/** Pin once across the full result set, before choosing the page. */
export function orderFeed(memos: readonly Memo[]): Memo[] {
  const pinned: Memo[] = []
  const rest: Memo[] = []
  for (const memo of memos) (memo.pinned ? pinned : rest).push(memo)
  return [...pinned, ...rest]
}

export function pageBounds(total: number, requested: number, size: number) {
  const count = Math.max(1, Math.ceil(total / size))
  const page = Math.max(1, Math.min(requested, count))
  const start = (page - 1) * size
  return { page, count, start, end: Math.min(start + size, total) }
}

/** Date hints help find a month without trying each page. Old pins can skew the range. */
export function pageDates(ordered: readonly Memo[], size: number): string[] {
  const labels: string[] = []
  for (let start = 0; start < ordered.length; start += size) {
    const last = Math.min(start + size, ordered.length) - 1
    let first = start
    while (first <= last && ordered[first]?.pinned) first++
    if (first > last) {
      labels.push('置顶笔记')
      continue
    }
    const from = dayOf(ordered[last]!.createdAt)
    const to = dayOf(ordered[first]!.createdAt)
    labels.push(from === to ? from : `${from} 至 ${to}`)
  }
  return labels
}
