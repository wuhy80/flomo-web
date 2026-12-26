import { tokenizeInline, type InlineToken } from './inline.ts'

/** The comments deliberately leave the original Markdown image lines intact.
 * Recognise only a complete, explicit group of standalone images. */
export const GALLERY_END = '<!--/flomo-gallery-->'
const opening = /^<!--flomo-gallery:([234]):(4|8|12)-->$/

export interface Gallery {
  columns: number
  gap: number
  images: InlineToken[]
}

export function standaloneImage(line: string) {
  const text = line.trim()
  if (!text.startsWith('![') || text.includes('\n')) return null
  const tokens = tokenizeInline(text)
  return tokens.length === 1 && tokens[0]!.type === 'image' ? tokens[0]! : null
}

export function galleryAt(lines: readonly string[], start: number) {
  const line = lines[start]
  if (!line?.includes('<!--flomo-gallery:')) return null
  const match = opening.exec(line.trim())
  if (!match) return null
  const images: InlineToken[] = []
  let end = start + 1
  while (end < lines.length) {
    const image = standaloneImage(lines[end]!)
    if (!image) break
    images.push(image)
    end++
  }
  if (images.length < 2 || lines[end]?.trim() !== GALLERY_END) return null
  const gallery: Gallery = { columns: Number(match[1]), gap: Number(match[2]), images }
  return { gallery, end: end + 1 }
}
