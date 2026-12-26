import { imageSpans, tokenizeInline } from '@flomo/core'
import { liveRows } from './markdown-live.ts'

/** Edit one checked occurrence. Equal URLs can have independent labels and sizes. */
export type ImageChange = number | { alt: string } | { url: string } | 'remove'
export function resizeImage(source: string, index: number, ref: string, alt: string, width?: ImageChange) {
  if (typeof width === 'number' && (!Number.isInteger(width) || width < 1 || width > 9999)) return null
  for (const row of liveRows(source)) {
    if (row.source.startsWith('```')) continue
    for (const [from, to] of imageSpans(row.source)) {
      if (index-- !== 0) continue
      const raw = row.source.slice(from, to)
      const token = tokenizeInline(raw)[0]
      if (token?.type !== 'image' || token.url !== ref || token.value !== alt || token.width === width) return null
      const end = row.start + to
      const start = row.start + from
      const label = typeof width === 'object' && 'alt' in width ? width.alt : alt
      const url = typeof width === 'object' && 'url' in width ? width.url : ref
      const size = typeof width === 'object' ? token.width : width
      if (/[\]\r\n]/.test(label) || /[\s)]/.test(url)) return null
      const suffix = width === 'remove' ? '' : '![' + label + '](' + url + ')' + (size ? '{width=' + size + '}' : '')
      const position = (at: number) => at < start ? at : at < end ? start : at + suffix.length - (end - start)
      return { value: source.slice(0, start) + suffix + source.slice(end), position }
    }
  }
  return null
}
