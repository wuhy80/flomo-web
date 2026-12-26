import { protectedInlineSpans } from './inline.ts'
import type { OutlineRow } from './outline.ts'

export interface OutlineMatch {
  at: number
  start: number
  end: number
  editable: boolean
}

/** Offsets use the original UTF-16 string, just like textarea selections. */
export function findInOutline(rows: readonly OutlineRow[], query: string, exactCase = false): OutlineMatch[] {
  if (!query) return []
  const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const pattern = new RegExp(escaped, exactCase ? 'gu' : 'giu')
  const matches: OutlineMatch[] = []
  rows.forEach((row, at) => {
    let protectedSpans: Array<[number, number]> | undefined
    for (const found of row.text.matchAll(pattern)) {
      const start = found.index!
      const end = start + found[0].length
      protectedSpans ??= row.kind === 'block' ? [[0, row.text.length]] : protectedInlineSpans(row.text)
      matches.push({ at, start, end, editable: !protectedSpans.some(([a, b]) => start < b && end > a) })
    }
  })
  return matches
}

/** Apply matches in source order, treating '$' and backslashes in replacements literally. */
export function replaceInOutline(rows: readonly OutlineRow[], matches: readonly OutlineMatch[], replacement: string) {
  const next = rows.slice()
  let at = -1
  let end = 0
  let body = ''
  const finish = () => {
    if (at >= 0) next[at] = { ...rows[at]!, text: body + rows[at]!.text.slice(end) }
  }
  for (const hit of matches) {
    if (!hit.editable) continue
    if (hit.at !== at) {
      finish()
      at = hit.at
      end = 0
      body = ''
    }
    body += rows[at]!.text.slice(end, hit.start) + replacement
    end = hit.end
  }
  finish()
  return next
}
