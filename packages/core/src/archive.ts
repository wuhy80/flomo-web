import { proseImageSpans } from './blocks.ts'
import { tokenizeInline } from './inline.ts'
import type { Memo } from './types.ts'

/** Only rewrite actual image targets. Literal paths and samples in code stay intact. */
function mapImages(content: string, map: (ref: string) => string): string {
  if (!content.includes('![')) return content
  let result = ''
  let cursor = 0
  for (const [start, end] of proseImageSpans(content)) {
    const raw = content.slice(start, end)
    const ref = tokenizeInline(raw)[0]?.url
    if (!ref) continue
    const at = start + raw.indexOf('](') + 2
    result += content.slice(cursor, at) + map(ref)
    cursor = at + ref.length
  }
  return result + content.slice(cursor)
}

export function mapMemoImages(memo: Memo, map: (ref: string) => string): Memo {
  const content = mapImages(memo.content, map)
  return { ...memo, content, ...(memo.images && { images: memo.images.map(map) }) }
}

/** Retain a reversible filename so moving a bucket picture into a backup
 * leaves bookmarks and node references to its paragraph valid. */
export function archivedMediaName(ref: string, used: ReadonlySet<string>) {
  const [day, name] = ref.slice('r2/'.length).split('/')
  let index = 0
  let path: string
  do { path = day + '/flomo-r2-' + index++ + '-' + name } while (used.has(path))
  return path
}

export function originalImageRefs(text: string) {
  return text.includes('/flomo-r2-') ? mapImages(text, ref =>
    ref.replace(/^([\d-]+)\/flomo-r2-\d+-/, 'r2/$1/')) : text
}

export function storedImage(ref: string) {
  return /^(?:r2\/)?[\d-]+\/[\w.-]+$/.test(ref) && !ref.includes('..')
}

export interface ArchiveWriter {
  write: (path: string, data: Uint8Array) => void
  progress: (done: number, total: number) => void
  signal: AbortSignal
}
