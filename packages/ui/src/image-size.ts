import { imageSpans, tokenizeInline } from '@flomo/core'
import { liveRows } from './markdown-live.ts'

/** Editing changes just the width suffix. Never rewrite an attachment URL or
 * round-trip the text through a serializer. Equal URLs can have different sizes. */
export function resizeImage(source: string, index: number, ref: string, alt: string, width?: number) {
  if (width !== undefined && (!Number.isInteger(width) || width < 1 || width > 9999)) return null
  for (const row of liveRows(source)) {
    if (row.source.startsWith('```')) continue
    for (const [from, to] of imageSpans(row.source)) {
      if (index-- !== 0) continue
      const raw = row.source.slice(from, to)
      const token = tokenizeInline(raw)[0]
      if (token?.type !== 'image' || token.url !== ref || token.value !== alt || token.width === width) return null
      const end = row.start + to
      const start = end - (raw.match(/\{width=\d+\}$/)?.[0].length ?? 0)
      const suffix = width === undefined ? '' : '{width=' + width + '}'
      const position = (at: number) => at < start ? at : at < end ? start : at + suffix.length - (end - start)
      return { value: source.slice(0, start) + suffix + source.slice(end), position }
    }
  }
  return null
}
