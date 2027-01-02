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

// A plain, single-line source row can use a shared wrapping text placeholder.
// Short lists and quotes are grouped separately using their own metrics.
function plain(source: string) {
  return /^[\p{L}\p{N} ，。？！、：；,.!?…]*$/u.test(source)
}

// Use the same field order as liveRows to keep one object shape in the
// hot loop that shifts the remainder of a long document after each edit.
function relocate(row: LiveRow, chars: number, lines: number): LiveRow {
  return { line: row.line + lines, start: row.start + chars, end: row.end + chars,
    source: row.source, prefix: row.prefix, indent: row.indent, number: row.number }
}

function parseDocument(value: string): LiveDocument {
  const rows = liveRows(value)
  const headings: LiveDocument['headings'] = []
  const prose = rows.map((r, index) => {
    const h = /^ {0,3}(#{1,6})[ \t]+(.+)/.exec(r.source)
    if (h) headings.push({ index, title: headingLabel(h[2]!.replace(/\s+#+\s*$/, '')), level: h[1]!.length, start: r.start, line: r.line })
    return !r.indent && !r.prefix && plain(r.source)
  })
  return { value, rows, headings, prose }
}

/** Parse changes to syntax together with their neighbouring blocks. Only a
 * standalone empty row separates blocks. Blank lines inside a code fence
 * belong to that row's source. If opening a fence absorbs
 * the final separator the old suffix is no longer independent. */
function patchBlocks(value: string, previous: LiveDocument, caret: number): LiveDocument | undefined {
  const { rows: old, value: before } = previous
  const delta = value.length - before.length
  // Deleting a blank separator can join two previously independent blocks.
  // Include the whole removed span, even when the caret lands on a newline.
  let until = Math.min(old.length, rowAt(old, caret - delta) + 1)
  let from = delta < 0 ? Math.min(until - 1, rowAt(old, caret)) : until - 1
  while (from && old[from - 1]!.source !== '') from--
  while (until < old.length && old[until]!.source !== '') until++
  const first = old[from]!
  const stop = old[until]
  const end = stop ? stop.start + delta : value.length
  if (end < first.start || (!from && !stop) ||
      value.slice(0, first.start) !== before.slice(0, first.start) ||
      (stop && value.slice(end - 1) !== before.slice(stop.start - 1))) return
  const local = parseDocument(value.slice(first.start, end))
  const last = local.rows.at(-1)!
  if (stop && (last.source !== '' || last.start !== end - first.start)) return
  const count = local.rows.length - Number(!!stop)
  const lineDelta = stop ? first.line + last.line - stop.line : 0
  const rowDelta = from + count - until
  const rows = old.slice(0, from)
  for (let i = 0; i < count; i++) rows.push(relocate(local.rows[i]!, first.start, first.line))
  for (let i = until; i < old.length; i++) {
    rows.push(delta || lineDelta ? relocate(old[i]!, delta, lineDelta) : old[i]!)
  }
  const headings = previous.headings.filter(h => h.index < from)
  for (const h of local.headings) headings.push({ ...h, index: h.index + from,
    line: h.line + first.line, start: h.start + first.start })
  for (const h of previous.headings) {
    if (h.index >= until) headings.push({ ...h, index: h.index + rowDelta,
      line: h.line + lineDelta, start: h.start + delta })
  }
  const prose = previous.prose.slice(0, from).concat(local.prose.slice(0, count), previous.prose.slice(until))
  return { value, rows, headings, prose }
}

/** Reuse the old structure for single-line prose edits. Reparse a bounded
 * region for structural changes, falling back if a change crosses it. */
export function updateDocument(value: string, previous?: LiveDocument, caret = value.length): LiveDocument {
  if (previous?.value === value) return previous
  if (previous && previous.rows.length > 80) {
    const delta = value.length - previous.value.length
    const index = rowAt(previous.rows, caret - delta)
    const old = previous.rows[index]
    if (old && old.end + delta >= old.start) {
      const source = value.slice(old.start, old.end + delta)
      const ordinary = (s: string) => /^[\p{L}]/u.test(s) && !/[\n|]/.test(s) && !s.endsWith('  ')
      // A list item's marker, checkbox, nesting and continuation must remain
      // unchanged. Never use this path for a heading or a table separator.
      const list = old.prefix > old.indent && /^[-*+\d]/.test(old.source[old.indent]!)
      const prefix = list ? old.prefix : 0
      if ((!old.prefix || list) && ordinary(source.slice(prefix)) && ordinary(old.source.slice(prefix)) &&
        value.slice(0, old.start + prefix) === previous.value.slice(0, old.start + prefix)
        && value.slice(old.end + delta) === previous.value.slice(old.end)) {
        const rows = previous.rows.slice()
        rows[index] = { line: old.line, start: old.start, end: old.end + delta,
          source, prefix: old.prefix, indent: old.indent, number: old.number }
        if (delta) for (let i = index + 1; i < rows.length; i++) {
          rows[i] = relocate(rows[i]!, delta, 0)
        }
        // Plain typing cannot change section boundaries. Reuse the parsed
        // labels and classification, updating only offsets after this edit.
        let prose = previous.prose
        const simple = !list && plain(source)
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
    const patch = patchBlocks(value, previous, caret)
    if (patch) return patch
  }
  return parseDocument(value)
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
