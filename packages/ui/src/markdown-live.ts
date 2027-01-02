import { calloutHeader, codeFence, markupOf, parseListLine, proseImageSpans, readNodeRef, readOutline, tokenizeInline } from '@flomo/core'
import type { InlineToken } from '@flomo/core'

export interface LiveRow {
  line: number
  start: number
  end: number
  source: string
  prefix: number
  indent: number
  number?: number
}

/** Only the view is partitioned. The native field always owns the entire document.
 * Keep hard breaks, fences and pipe tables together, including incomplete fences. */
export function liveRows(value: string): LiveRow[] {
  const { rows, before } = readOutline(value)
  const parts: LiveRow[] = []
  let line = 0
  let start = 0
  const push = (lines: number, prefix = 0, indent = 0, number?: number) => {
    let end = start - 1
    for (let i = 0; i < lines; i++) {
      end = value.indexOf('\n', end + 1)
      if (end === -1) end = value.length
    }
    const source = value.slice(start, end)
    parts.push({ line, start, end, source, prefix, indent, number })
    line += lines
    start = end + 1
  }
  before.forEach(() => push(1))
  for (const row of rows) {
    const prefix = row.indent.length + row.lead.length
    const number = /^\d/.test(row.lead) ? Number.parseInt(row.lead, 10) : undefined
    push(row.text.split('\n').length, prefix, row.indent.length, number)
    row.blanks.forEach(() => push(1))
  }
  if (!parts.length) push(1)
  return parts
}

/** A short item can share a fixed-height spacer with adjacent items. Leave
 * headings, nested items, multiline blocks, callouts and media mounted, as
 * their height, state or position in the outline is significant. */
export function shortItem(row: LiveRow, columns: number) {
  if (row.indent) return
  const text = row.source
  if (text.length - row.prefix + 2 > columns || text.includes('\n')) return
  if (/^> [\p{L}\p{N}][\p{L}\p{N} ，。？！、：；,.!?…*_]*$/u.test(text)) return 'quote'
  if (!row.prefix) return
  const item = parseListLine(text)
  if (!item || !/^[\p{L}\p{N} ，。？！、：；,.!?…*_]+$/u.test(item.text)) return
  return item.task === null ? 'list' : 'task'
}

/** Inserting a line above a picture changes its line number, not its identity.
 * Count all occurrences, including hidden and currently edited rows. */
export function imageRowKeys(rows: readonly LiveRow[]) {
  const keys = new Map<number, string>()
  const counts = new Map<string, number>()
  for (const row of rows) {
    if (!row.source.includes('![') || codeFence(row.source)) continue
    const span = proseImageSpans(row.source)[0]
    if (!span) continue
    const url = tokenizeInline(row.source.slice(...span))[0]?.url
    if (!url) continue
    const n = counts.get(url) ?? 0
    counts.set(url, n + 1)
    keys.set(row.line, 'image:' + n + ':' + url)
  }
  return keys
}

/** Rows and their ends are in source order. A newline belongs to the preceding row. */
export function rowAt(rows: readonly LiveRow[], at: number) {
  let low = 0, high = rows.length
  while (low < high) {
    const mid = (low + high) >>> 1
    if (rows[mid]!.end < at) low = mid + 1
    else high = mid
  }
  return low
}

/** A multi-row selection reveals all the
 * source it covers, so copy, drag, indentation and undo stay native. */
export function liveRange(rows: readonly LiveRow[], from: number, to: number) {
  const first = Math.min(rows.length - 1, rowAt(rows, from))
  const last = from === to ? first : Math.min(rows.length - 1, rowAt(rows, to))
  return { first, last }
}

/** Keep source coordinates for every visible run. Multiline structures and
 * media retain their native source editing path, as do range selections. */
export function liveInline(source: string, at: number) {
  if (!source || source.includes('\n') || source.startsWith('>') ||
      codeFence(source) || source.includes('![') || at < 0 || at > source.length) return null
  const heading = /^ {0,3}(#{1,6})[ \t]+/.exec(source)
  if (!heading && !/[\\*~^_#=$`\[<@]|https?:\/\//.test(source)) return null
  const item = parseListLine(source)
  const prefix = item ? source.slice(0, source.length - item.text.length) : heading?.[0] ?? ''
  let start = prefix.length
  const parts = tokenizeInline(source.slice(start)).map(token => {
    const end = start + (markupOf(token) ?? token.value).length
    const raw = (start < at && at < end) || (token.type === 'text' && !token.raw)
    const part = { start, end, raw, token }
    start = end
    return part
  })
  if (!heading && parts.every(p => p.raw)) return null
  if (prefix) parts.unshift({ start: 0, end: prefix.length, raw: true, token: { type: 'text', value: prefix } })
  return { parts, level: heading?.[1]?.length }
}

/** Map a click in rendered text back to the exact UTF-16 offset, skipping
 * Markdown delimiters, link destinations, image refs and collapsed task boxes. */
export function inlineOffset(source: string, visible: number) {
  let result: number | undefined
  function walk(tokens: InlineToken[], raw: string, base: number) {
    let i = 0
    for (const token of tokens) {
      const { type, value } = token
      let lead = 0
      let size = value.length
      let shown = value
      switch (type) {
        case 'strong': case 'strike': case 'mark': lead = 2; size += 4; break
        case 'em': case 'sup': case 'sub': lead = 1; size += 2; break
        case 'code':
          size = markupOf(token)!.length
          lead = (size - value.length) / 2
          break
        case 'underline': lead = 3; size += 7; break
        case 'tag': shown = '#' + value; size++; break
        case 'text':
          if (token.raw) { size = token.raw.length; lead = size - value.length }
          break
        case 'link':
          shown = token.alias ?? '[[' + value + ']]'
          size = markupOf(token)!.length
          if (token.alias) lead = raw.indexOf(token.alias, raw.indexOf('|', i) + 1) - i
          break
        case 'math': shown = '▧'; size += 2; break
        case 'footnote': shown = '[^' + value + ']'; size += 3; break
        case 'memoref': shown = (readNodeRef(value)?.day ?? 'MEMO') + '>'; size += 3; break
        case 'mdlink': lead = 1; size += 4 + token.url!.length; break
        case 'image': shown = ''; size = markupOf(token)!.length; break
      }
      if (token.children) walk(token.children, value, base + i + lead)
      else if (shown && visible <= shown.length) {
        const at = type === 'memoref' || type === 'math' ? (visible * 2 < shown.length ? 0 : size)
          : type === 'link' && !token.alias && visible >= 2 ? visible + size - shown.length : visible
        result = base + i + lead + at
      } else visible -= shown.length
      if (result !== undefined) return
      i += size
    }
  }
  walk(tokenizeInline(source), source, 0)
  return result ?? source.length
}

/** The DOM labels code without the opening fence or the quote prefix on
 * every line. Restore those offsets before handing the position to the field. */
export function quoteCaret(row: LiveRow, line: number, depth: number, visible: number) {
  const lines = row.source.split('\n')
  let offset = row.start
  for (let i = 0; i < line; i++) offset += lines[i]!.length + 1
  if (!depth) return liveCaret({ ...row, start: offset, source: lines.slice(line).join('\n') }, visible)
  for (let i = line; i < lines.length; i++) {
    const raw = lines[i]!
    let at = 0
    for (let level = 0; level < depth; level++) {
      if (raw[at++] !== '>') return offset
      if (raw[at] === ' ' || raw[at] === '\t') at++
    }
    if (i === line) {
      if (codeFence(raw.slice(at))?.single !== undefined) return offset + raw.indexOf('$$', at) + 2 + visible
    } else {
      if (visible <= raw.length - at) return offset + at + visible
      visible -= raw.length - at + 1
    }
    offset += raw.length + 1
  }
  return row.end
}

export function liveCaret(row: LiveRow, visible: number) {
  const { source, prefix } = row
  const fence = codeFence(source)
  if (fence) {
    if (fence.single !== undefined) return row.start + source.indexOf('$$') + 2 + Math.min(fence.single.length, visible)
    const first = source.indexOf('\n')
    return first < 0 ? row.end : Math.min(row.end, row.start + first + 1 + visible)
  }
  let start = row.start
  for (const [i, line] of source.split('\n').entries()) {
    let lead = source.startsWith('>') ? /^>\s?/.exec(line)![0].length
      : i === 0 ? prefix : row.indent + 2
    if (i === 0 && source.startsWith('>')) lead += calloutHeader(line.slice(lead))?.prefix ?? 0
    const last = start + line.length === row.end
    // Soft breaks in a list hide two spaces and its continuation indent.
    const label = line.slice(lead, !last && prefix ? -2 : undefined)
    const width = last ? Infinity : inlineTextLength(tokenizeInline(label))
    if (visible <= width) return start + lead + inlineOffset(label, visible)
    visible -= width + 1
    start += line.length + 1
  }
  return row.end
}

function inlineTextLength(tokens: InlineToken[]): number {
  return tokens.reduce((n, t) => n + (t.children ? inlineTextLength(t.children)
    : t.type === 'math' ? 1 : t.type === 'footnote' ? t.value.length + 3
    : t.type === 'image' ? 0 : t.type === 'memoref' ? (readNodeRef(t.value)?.day ?? 'MEMO').length + 1
    : t.alias ? t.alias.length : t.value.length + (t.type === 'tag' ? 1 : t.type === 'link' ? 4 : 0)), 0)
}
