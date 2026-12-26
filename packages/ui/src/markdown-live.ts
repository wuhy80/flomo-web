import { flattenTokens, markupOf, readNodeRef, readOutline, tokenizeInline } from '@flomo/core'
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

/** Inserting a line above a picture changes its line number, not its identity.
 * Count all occurrences, including hidden and currently edited rows. */
export function imageRowKeys(rows: readonly LiveRow[]) {
  const keys = new Map<number, string>()
  const counts = new Map<string, number>()
  for (const row of rows) {
    if (!row.source.includes('![') || row.source.startsWith('```')) continue
    const url = flattenTokens(tokenizeInline(row.source)).find(t => t.type === 'image')?.url
    if (!url) continue
    const n = counts.get(url) ?? 0
    counts.set(url, n + 1)
    keys.set(row.line, 'image:' + n + ':' + url)
  }
  return keys
}

/** Newlines belong to the preceding row. A multi-row selection reveals all the
 * source it covers, so copy, drag, indentation and undo stay native. */
export function liveRange(rows: readonly LiveRow[], from: number, to: number) {
  const first = rows.findIndex((row) => row.end >= from)
  const last = from === to ? first : rows.findIndex((row) => row.end >= to)
  return { first: first < 0 ? rows.length - 1 : first, last: last < 0 ? rows.length - 1 : last }
}

/** Map a click in rendered text back to the exact UTF-16 offset, skipping
 * Markdown delimiters, link destinations, image refs and collapsed task boxes. */
function inlineOffset(source: string, visible: number) {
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
        case 'em': case 'code': lead = 1; size += 2; break
        case 'underline': lead = 3; size += 7; break
        case 'tag': shown = '#' + value; size++; break
        case 'link': shown = '[[' + value + ']]'; size = raw.indexOf(']]', i) + 2 - i; break
        case 'memoref': shown = (readNodeRef(value)?.day ?? 'MEMO') + '>'; size += 3; break
        case 'mdlink': lead = 1; size += 4 + token.url!.length; break
        case 'image': shown = ''; size = markupOf(token)!.length; break
      }
      if (token.children) walk(token.children, value, base + i + lead)
      else if (shown && visible <= shown.length) {
        const at = type === 'memoref' ? (visible * 2 < shown.length ? 0 : size)
          : type === 'link' && visible >= 2 ? visible + size - shown.length : visible
        result = base + i + lead + at
      } else visible -= shown.length
      if (result !== undefined) return
      i += size
    }
  }
  walk(tokenizeInline(source), source, 0)
  return result ?? source.length
}

export function liveCaret(row: LiveRow, visible: number) {
  const { source, prefix } = row
  if (source.startsWith('```')) {
    const first = source.indexOf('\n')
    return first < 0 ? row.end : Math.min(row.end, row.start + first + 1 + visible)
  }
  let start = row.start
  for (const [i, line] of source.split('\n').entries()) {
    const lead = source.startsWith('>') ? /^>\s?/.exec(line)![0].length
      : i === 0 ? prefix : row.indent + 2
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
    : t.type === 'image' ? 0 : t.type === 'memoref' ? (readNodeRef(t.value)?.day ?? 'MEMO').length + 1
    : t.value.length + (t.type === 'tag' ? 1 : t.type === 'link' ? 4 : 0)), 0)
}
