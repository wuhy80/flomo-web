import { codeFenceRanges, decodeTableCell, encodeTableCell, headingLabel, protectedInlineSpans, tableRowParts } from '@flomo/core'
import { liveRows, rowAt } from './markdown-live.ts'
import type { LiveRow } from './markdown-live.ts'
import type { OutlineHeading } from './outline.ts'

interface LiveDocument {
  value: string
  rows: LiveRow[]
  headings: (OutlineHeading & { index: number; start: number })[]
  prose: boolean[]
}

// Only plain, single-line source rows can use a shared text placeholder.
// Lists, inline markup and rich blocks retain their own state and geometry.
function plain(source: string) {
  return /^[\p{L}\p{N} ，。？！、：；,.!?…]*$/u.test(source)
}

/** Fast path for typing within one ordinary paragraph. Block syntax always
 * goes back through the full parser, including table and fence boundaries. */
export function updateDocument(value: string, previous?: LiveDocument, caret = value.length): LiveDocument {
  if (previous?.value === value) return previous
  if (previous && previous.rows.length > 80) {
    const delta = value.length - previous.value.length
    const index = rowAt(previous.rows, caret - delta)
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
        // Plain typing cannot change section boundaries. Reuse the parsed
        // labels and classification, updating only offsets after this edit.
        let prose = previous.prose
        const simple = plain(source)
        if (prose[index] !== simple) {
          prose = prose.slice()
          prose[index] = simple
        }
        const headings = delta && (previous.headings.at(-1)?.index ?? -1) > index
          ? previous.headings.map(h => h.index > index ? { ...h, start: h.start + delta } : h)
          : previous.headings
        return { value, rows, headings, prose }
      }
    }
  }
  const rows = liveRows(value)
  const headings: LiveDocument['headings'] = []
  const prose = rows.map((r, index) => {
    const h = /^ {0,3}(#{1,6})[ \t]+(.+)/.exec(r.source)
    if (h) headings.push({ index, title: headingLabel(h[2]!.replace(/\s+#+\s*$/, '')), level: h[1]!.length, start: r.start, line: r.line })
    return !r.indent && !r.prefix && plain(r.source)
  })
  return { value, rows, headings, prose }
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
  const parts = line && tableRowParts(line)
  if (!parts || column < 0) return null
  const cells = parts.cells
  while (cells.length <= column) cells.push('  ')
  const raw = cells[column]!
  const text = decodeTableCell(raw)
  const replace = (input: string) => {
    if (text === input.trim()) return source
    const next = encodeTableCell(input)
    cells[column] = text ? raw.replace(raw.trim(), () => next) : ' ' + next + ' '
    lines[at] = parts.join(cells)
    return lines.join('\n')
  }
  return { text, replace }
}

export interface SourceRange { at: number; end: number }
export interface DocumentHit extends SourceRange { editable: boolean }

/** Index the whole document once per revision, even when the current
 * search is restricted to a selection that starts inside a fence. */
export function protectedSourceSpans(value: string) {
  const protectedSpans: Array<[number, number]> = []
  // Use the same destination boundaries as rendering, including nested parentheses.
  // Also keep unrecognised link schemes and relative destinations read-only.
  const prose = (from: number, to: number) => {
    const text = value.slice(from, to)
    const spans = protectedInlineSpans(text, from)
    for (const m of text.matchAll(/!?\[[^\]\n]*\]\((?!https?:\/\/)[^\n)]*\)/g)) {
      spans.push([from + m.index!, from + m.index! + m[0].length])
    }
    for (const m of text.matchAll(/<!--\/?flomo-gallery(?::[234]:(?:4|8|12))?-->/g)) {
      spans.push([from + m.index!, from + m.index! + m[0].length])
    }
    spans.sort((a, b) => a[0] - b[0])
    for (const span of spans) protectedSpans.push(span)
  }
  let from = 0
  for (const [start, end] of codeFenceRanges(value)) {
    prose(from, start)
    protectedSpans.push([start, end])
    from = end
  }
  prose(from, value.length)
  return protectedSpans
}

/** Matches are sorted, non-overlapping source offsets. */
export function protectMatches(matches: SourceRange[], protectedSpans: Array<[number, number]>): DocumentHit[] {
  let n = 0
  return matches.map(({ at, end }) => {
    while (protectedSpans[n] && protectedSpans[n]![1] <= at) n++
    return { at, end, editable: !protectedSpans[n] || protectedSpans[n]![0] >= end }
  })
}

export function documentHits(value: string, query: string) {
  if (!query) return []
  const matches: SourceRange[] = []
  for (let at = value.indexOf(query); at !== -1; at = value.indexOf(query, at + query.length)) {
    matches.push({ at, end: at + query.length })
  }
  return matches.length ? protectMatches(matches, protectedSourceSpans(value)) : []
}
