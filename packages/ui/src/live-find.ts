import { codeFence, markupOf, tokenizeInline, type InlineToken } from '@flomo/core'
import type { DocumentHit } from './markdown-document.ts'
import { rowAt, type LiveRow } from './markdown-live.ts'

export interface LiveMatches { hits: readonly DocumentHit[]; index: number }
export interface RowMatches { row: LiveRow; hits: DocumentHit[] }

/** Keep the complete match list for navigation/replacement. Only paint a
 * bounded window of hits, even when a common letter occurs thousands of times. */
export function liveFindRows(rows: readonly LiveRow[], matches?: LiveMatches) {
  const current = matches?.hits[matches.index]
  // A replacement may have shortened the document before Find repaints.
  if (!matches || !current || current.end > (rows.at(-1)?.end ?? 0)) return
  const byLine = new Map<number, RowMatches>()
  const from = Math.floor(matches.index / 500) * 500
  for (const hit of matches.hits.slice(from, from + 500)) {
    for (let i = rowAt(rows, hit.at); i < rows.length; i++) {
      const row = rows[i]!
      if (row.start >= hit.end) break
      let bucket = byLine.get(row.line)
      if (!bucket) byLine.set(row.line, bucket = { row, hits: [] })
      bucket.hits.push(hit)
      if (row.end >= hit.end) break
    }
  }
  return { current, byLine, first: rowAt(rows, current.at) }
}

/** Hide non-rendered destinations at their original UTF-16 offsets. In
 * particular a link's alias can repeat its target, and the word immediately
 * after an image can occur in its URL. Never map those words to hidden text. */
export function findTextSource(row: LiveRow) {
  const { source } = row
  const fence = codeFence(source)
  if (fence) {
    const start = source.indexOf('\n') + 1
    return '\0'.repeat(start) + source.slice(start)
  }
  if (!source.includes('[') && !source.includes('$')) return source
  const hidden: Array<[number, number]> = []
  function walk(tokens: InlineToken[], start: number) {
    for (const token of tokens) {
      const raw = markupOf(token) ?? token.value
      const end = start + raw.length
      if (token.type === 'image' || token.type === 'memoref' || token.type === 'math') hidden.push([start, end])
      else if (token.type === 'link' && token.alias) hidden.push([start, start + raw.indexOf('|') + 1])
      else if (token.type === 'mdlink') {
        const dest = raw.lastIndexOf('](')
        if (dest >= 0) hidden.push([start + dest, end])
      }
      if (token.children) {
        const lead = raw.indexOf(token.value)
        if (lead >= 0) walk(token.children, start + lead)
      }
      start = end
    }
  }
  walk(tokenizeInline(source), 0)
  if (!hidden.length) return source
  const parts: string[] = []
  let last = 0
  for (const [at, end] of hidden.sort((a, b) => a[0] - b[0])) {
    if (at < last || at < 0) continue
    parts.push(source.slice(last, at), '\0'.repeat(end - at))
    last = end
  }
  return parts.join('') + source.slice(last)
}
