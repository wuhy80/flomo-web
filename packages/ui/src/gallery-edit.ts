import { GALLERY_END, galleryAt, standaloneImage } from '@flomo/core'
import type { Gallery, InlineToken } from '@flomo/core'
import type { LiveRow } from './markdown-live.ts'

export interface GalleryGroup {
  start: number
  end: number
  line: number
  source: string
  images: InlineToken[]
  settings?: Pick<Gallery, 'columns' | 'gap'>
}

export function hasGalleryGroup(rows: readonly LiveRow[]) {
  let previous = false
  for (const { source } of rows) {
    if (source.includes('<!--flomo-gallery:') && galleryAt(source.split('\n'), 0)) return true
    const image = !!standaloneImage(source)
    if (previous && image) return true
    previous = image
  }
  return false
}

/** Existing galleries and candidate runs share the editor's block boundaries.
 * A table, a paragraph containing an image, or a fenced sample is never a candidate. */
export function galleryGroups(rows: readonly LiveRow[], from = 0, to = from) {
  const result: GalleryGroup[] = []
  for (let i = 0; i < rows.length;) {
    const row = rows[i]!
    const group = row.source.includes('<!--flomo-gallery:') && galleryAt(row.source.split('\n'), 0)
    if (group) {
      result.push({ ...row, settings: group.gallery, images: group.gallery.images })
      i++
      continue
    }
    if (!standaloneImage(row.source)) { i++; continue }
    const start = i
    const images: InlineToken[] = []
    while (i < rows.length) {
      const image = standaloneImage(rows[i]!.source)
      if (!image) break
      images.push(image)
      i++
    }
    if (images.length < 2) continue
    // A selection can narrow a longer run to just the requested image lines.
    const run = rows.slice(start, i)
    const selected = to > from ? run.filter(r => r.start < to && r.end > from) : []
    const chosen = selected.length >= 2 ? selected : run
    const first = chosen[0]!
    const index = run.indexOf(first)
    result.push({ start: first.start, end: chosen.at(-1)!.end, line: first.line,
      source: chosen.map(r => r.source).join('\n'), images: images.slice(index, index + chosen.length) })
  }
  return result
}

/** One source edit, including both delimiters, so native undo restores the
 * exact original image labels, width directives, spaces and order. */
export function editGallery(value: string, group: GalleryGroup, settings?: GalleryGroup['settings']) {
  const { start, end, source } = group
  if (value.slice(start, end) !== source) return null
  if (settings && (![2, 3, 4].includes(settings.columns) || ![4, 8, 12].includes(settings.gap))) return null
  const body = group.settings ? source.slice(source.indexOf('\n') + 1, source.lastIndexOf('\n')) : source
  const next = settings
    ? '<!--flomo-gallery:' + settings.columns + ':' + settings.gap + '-->\n' + body + '\n' + GALLERY_END
    : body
  if (next === source) return null
  const updated = value.slice(0, start) + next + value.slice(end)
  // Keep the gallery rendered when a neighbouring row can host the caret.
  const caret = end < value.length ? start + next.length + 1 : Math.max(0, start - 1)
  return { value: updated, caret }
}

/** Removing one image must also remove its row. With a single image left
 * there is no longer a gallery to keep. Return the retained source slice
 * for accurate caret mapping when removing both markers. */
export function removeGalleryImage(source: string, index: number) {
  if (!source.includes('<!--flomo-gallery:')) return null
  const lines = source.split('\n')
  const group = galleryAt(lines, 0)
  if (!group || group.end !== lines.length || !group.gallery.images[index]) return null
  if (group.gallery.images.length === 2) {
    const other = 2 - index
    const keep = lines[other]!
    const start = lines.slice(0, other).join('\n').length + 1
    return { value: keep, position: (at: number) => Math.max(0, Math.min(keep.length, at - start)) }
  }
  const from = lines.slice(0, index + 1).join('\n').length + 1
  const size = lines[index + 1]!.length + 1
  return { value: source.slice(0, from) + source.slice(from + size),
    position: (at: number) => at <= from ? at : Math.max(from, at - size) }
}
