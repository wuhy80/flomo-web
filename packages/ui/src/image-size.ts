import { proseImageSpans, tokenizeInline } from '@flomo/core'
import { removeGalleryImage } from './gallery-edit.ts'
import { liveRows } from './markdown-live.ts'
import type { LiveRow } from './markdown-live.ts'

/** Move the exact Markdown token, preserving the attachment, label and width.
 * Keep inline prose intact. A standalone image takes its line with it. */
export function moveImage(rows: LiveRow[], from: number, index: number, at: number) {
  const row = rows[from]
  if (!row || at < 0 || at > rows.length) return null
  const span = proseImageSpans(row.source)[index]
  if (!span) return null
  const [start, end] = span
  const snippet = row.source.slice(start, end)
  const lines = rows.map(r => r.source)
  const rest = removeGalleryImage(row.source, index)?.value ?? row.source.slice(0, start) + row.source.slice(end)
  if (rest) lines[from] = rest
  else {
    if (at === from || at === from + 1) return null
    lines.splice(from, 1)
    if (at > from) at--
  }
  lines.splice(at, 0, snippet)
  const value = lines.join('\n')
  const caret = at + 1 < lines.length ? lines.slice(0, at + 1).join('\n').length + 1 :
    Math.max(0, value.length - snippet.length - 1)
  return { value, caret }
}

/** Edit one checked occurrence. Equal URLs can have independent labels and sizes. */
export type ImageChange = number | { alt: string } | { url: string } | 'remove'
export function resizeImage(source: string, index: number, ref: string, alt: string, width?: ImageChange) {
  if (typeof width === 'number' && (!Number.isInteger(width) || width < 1 || width > 9999)) return null
  for (const row of liveRows(source)) {
    for (const [local, [from, to]] of proseImageSpans(row.source).entries()) {
      if (index-- !== 0) continue
      const raw = row.source.slice(from, to)
      const token = tokenizeInline(raw)[0]
      if (token?.type !== 'image' || token.url !== ref || token.value !== alt || token.width === width) return null
      const removed = width === 'remove' && removeGalleryImage(row.source, local)
      if (removed) {
        const value = source.slice(0, row.start) + removed.value + source.slice(row.end)
        const position = (at: number) => at <= row.start ? at : at >= row.end ? at + value.length - source.length :
          row.start + removed.position(at - row.start)
        return { value, position }
      }
      const end = row.start + to
      const start = row.start + from
      const label = typeof width === 'object' && 'alt' in width ? width.alt : alt
      const url = typeof width === 'object' && 'url' in width ? width.url : ref
      const size = typeof width === 'object' ? token.width : width
      if (/[\]\r\n]/.test(label)) return null
      const suffix = width === 'remove' ? '' : '![' + label + '](' + url + ')' + (size ? '{width=' + size + '}' : '')
      if (suffix && tokenizeInline(suffix)[0]?.url !== url) return null
      const position = (at: number) => at < start ? at : at < end ? start : at + suffix.length - (end - start)
      return { value: source.slice(0, start) + suffix + source.slice(end), position }
    }
  }
  return null
}
