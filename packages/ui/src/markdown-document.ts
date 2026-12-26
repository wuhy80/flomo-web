import { liveRows } from './markdown-live.ts'
import type { LiveRow } from './markdown-live.ts'

/** Fast path for typing within one ordinary paragraph. Block syntax always
 * goes back through the full parser, including table and fence boundaries. */
export function updateRows(value: string, previous?: { value: string; rows: LiveRow[] }, caret = value.length) {
  if (previous && previous.rows.length > 80) {
    const delta = value.length - previous.value.length
    const index = previous.rows.findIndex(row => row.end >= caret - delta)
    const old = previous.rows[index]
    if (old && old.end + delta >= old.start && !old.prefix && !old.indent) {
      const source = value.slice(old.start, old.end + delta)
      const ordinary = (s: string) => /^[\p{L}]/u.test(s) && !/[\n|]/.test(s) && !s.endsWith('  ')
      if (ordinary(source) && ordinary(old.source) && value.startsWith(previous.value.slice(0, old.start))
        && value.endsWith(previous.value.slice(old.end))) {
        const rows = previous.rows.slice()
        rows[index] = { ...old, end: old.end + delta, source }
        if (delta) for (let i = index + 1; i < rows.length; i++) {
          const row = rows[i]!
          rows[i] = { ...row, start: row.start + delta, end: row.end + delta }
        }
        return rows
      }
    }
  }
  return liveRows(value)
}

export function sectionEnd(rows: LiveRow[], index: number) {
  const level = /^ {0,3}(#{1,6})\s/.exec(rows[index]!.source)?.[1]?.length
  let end = index + 1
  if (level) {
    while (end < rows.length && (/^ {0,3}(#{1,6})\s/.exec(rows[end]!.source)?.[1]?.length ?? 7) > level) end++
  } else if (/^\s*(?:[-+*]|\d+[.)])\s/.test(rows[index]!.source)) {
    while (end < rows.length && rows[end]!.indent > rows[index]!.indent) end++
  }
  return end
}

export function shiftSection(rows: LiveRow[], index: number, amount: -1 | 1) {
  if (!/^ {0,3}#{1,6}\s/.test(rows[index]?.source ?? '')) return null
  const end = sectionEnd(rows, index)
  const output = rows.map(r => r.source)
  for (let i = index; i < end; i++) {
    const src = output[i]!
    const heading = /^( {0,3})(#{1,6})(?=\s)/.exec(src)
    if (!heading) continue
    const level = heading[2]!.length + amount
    if (level < 1 || level > 6) return null
    output[i] = heading[1] + '#'.repeat(level) + src.slice(heading[0].length)
  }
  return { value: output.join('\n'), caret: rows[index]!.start }
}

export function changeBlock(rows: LiveRow[], from: number, at: number, action: 'copy' | 'delete' | 'move') {
  if (!rows[from] || at < 0 || at > rows.length) return null
  const end = sectionEnd(rows, from)
  const source = rows.map(row => row.source)
  const block = source.slice(from, end)
  if (action === 'move' && at >= from && at <= end) return null
  if (action !== 'copy') source.splice(from, block.length)
  const dest = action === 'copy' ? end : action === 'delete' ? from : at > from ? at - block.length : at
  if (action !== 'delete') source.splice(dest, 0, ...block)
  const value = source.join('\n')
  return { value, caret: Math.min(value.length, source.slice(0, dest).join('\n').length + Number(dest > 0)) }
}

/** Edit just the requested cell, preserving the separator, spacing and any
 * extra cells in the original row. The rendered grid pads short rows. */
export function tableCell(source: string, row: number, column: number) {
  const lines = source.split('\n')
  const at = row === 0 ? 0 : row + 1
  const line = lines[at]
  if (!line || !/^\s*\|.*\|\s*$/.test(line) || column < 0) return null
  const parts = line.split('|')
  const tail = parts.pop()!
  const cell = column + 1
  while (parts.length <= cell) parts.push('  ')
  const raw = parts[cell]!
  const text = raw.trim()
  const replace = (input: string) => {
    const next = input.trim().replaceAll('|', '｜').replace(/[\r\n]+/g, ' ')
    if (text === next) return source
    parts[cell] = text ? raw.replace(text, () => next) : ' ' + next + ' '
    lines[at] = [...parts, tail].join('|')
    return lines.join('\n')
  }
  return { text, replace }
}

/** Search the entire source, but don't rewrite references or example code. */
export function documentHits(value: string, query: string) {
  if (!query) return []
  const skip = /^```[^\n]*(?:\n(?!```)[^\n]*)*(?:\n```[^\n]*)?|`[^`\n]*`|!?\[[^\]\n]*\]\([^\n)]*\)(?:\{width=\d+\})?|\[\[.*?\]\]|@\[[^\]\n]*\]|https?:\/\/\S+|#日记\/\d{4}\/\d+\/\d+/gm
  const protectedSpans = Array.from(value.matchAll(skip), m => [m.index!, m.index! + m[0].length] as const)
  let n = 0
  const hits = []
  for (let at = value.indexOf(query); at !== -1; at = value.indexOf(query, at + query.length)) {
    while (protectedSpans[n] && protectedSpans[n]![1] <= at) n++
    hits.push({ at, editable: !protectedSpans[n] || protectedSpans[n]![0] >= at + query.length })
  }
  return hits
}
