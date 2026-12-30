import { browserCacheArea } from './cache-area.ts'

export interface MemoEditLayout {
  maxLines: number
  extraLines: number
}

export const DEFAULT_MEMO_EDIT_LAYOUT: MemoEditLayout = { maxLines: 25, extraLines: 3 }
export const MEMO_LINE_LIMITS = {
  maxLines: { min: 1, max: 100 },
  extraLines: { min: 0, max: 20 },
}

const STORAGE_KEY = 'flomo-sim:memo-edit-layout:v1'
type LayoutStorage = Pick<Storage, 'getItem' | 'setItem'>

export function loadMemoEditLayout(area: LayoutStorage = browserCacheArea()): MemoEditLayout {
  try {
    const saved = JSON.parse(area.getItem(STORAGE_KEY) ?? 'null')
    const read = (key: keyof MemoEditLayout) => {
      const n = saved?.[key]
      const { min, max } = MEMO_LINE_LIMITS[key]
      return Number.isInteger(n) && n >= min && n <= max ? n : DEFAULT_MEMO_EDIT_LAYOUT[key]
    }
    return { maxLines: read('maxLines'), extraLines: read('extraLines') }
  } catch {
    return { ...DEFAULT_MEMO_EDIT_LAYOUT }
  }
}

/** The browser cache tolerates unavailable storage. Verify before showing a success message. */
export function saveMemoEditLayout(layout: MemoEditLayout, area: LayoutStorage = browserCacheArea()) {
  try {
    const json = JSON.stringify(layout)
    area.setItem(STORAGE_KEY, json)
    return area.getItem(STORAGE_KEY) === json
  } catch {
    return false
  }
}
