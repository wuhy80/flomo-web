import { imageSpans, readNodeRef, tokenizeInline } from '@flomo/core'
import type { InlineToken, OutlineRow } from '@flomo/core'

// Rows are replaced on edit. Share their parsed tokens between the directory,
// controls, preview and thumbnails without rescanning every row on each key.
const previews = new WeakMap<OutlineRow, { tokens: InlineToken[]; images: InlineToken[]; label: string }>()

export function outlinePreview(row: OutlineRow) {
  const cached = previews.get(row)
  if (cached) return cached
  const images: InlineToken[] = []
  const caption = (tokens: InlineToken[]): InlineToken[] => tokens.flatMap((token) => {
    if (token.type === 'image') {
      images.push(token)
      return []
    }
    if (!token.children) return [token]
    const children = caption(token.children)
    return children.length ? [{ ...token, children }] : []
  })
  const plain = (token: InlineToken): string => {
    if (token.children) return token.children.map(plain).join('')
    if (token.type === 'tag') return '#' + token.value
    if (token.type === 'memoref') return readNodeRef(token.value)?.day ?? 'MEMO'
    return token.alias ?? token.value
  }
  const block = row.kind === 'block'
  const tokens = block ? [] : caption(tokenizeInline(row.text))
  // Multi-image pastes put each thumbnail on a separate source line.
  if (images.length) {
    while (tokens.at(-1)?.type === 'text' && !tokens.at(-1)!.value.trim()) tokens.pop()
  }
  const text = block ? row.text : tokens.map(plain).join('')
  const label = text.trim().split('\n')[0]?.slice(0, 60) || (images.length ? '图片' : '空白项')
  const result = { tokens, images, label }
  previews.set(row, result)
  return result
}

/** Each image is one caret stop in a text field. Only source offsets ever
 * leave the field (selection, split, cursor restore, find and clipboard). */
export function outlineField(source: string, raw = false) {
  const spans = !raw && source.includes('![') ? imageSpans(source) : []
  let previous = 0
  let text = ''
  const images = spans.map(([start, end]) => {
    text += source.slice(previous, start)
    const at = text.length
    text += '▧'
    previous = end
    return { start, end, at }
  })
  text += source.slice(previous)
  const toSource = (offset: number) => {
    let result = offset
    for (const image of images) {
      if (image.at >= offset) break
      result += image.end - image.start - 1
    }
    return result
  }
  const toField = (offset: number, roundUp = false) => {
    let result = offset
    for (const image of images) {
      if (image.start >= offset) break
      if (offset < image.end) return image.at + Number(roundUp)
      result -= image.end - image.start - 1
    }
    return result
  }
  const update = (next: string, caret: number) => {
    if (!images.length || next === text) return images.length ? source : next
    // Wrapping a selection in formatting changes both ends. Keep literal ▧
    // characters distinct from image placeholders, even inside the selection.
    const markers = [...text.matchAll(/▧/g)]
    if (markers.length === next.match(/▧/g)?.length) {
      let index = 0
      return next.replace(/▧/g, () => {
        const at = markers[index++]!.index!
        return source.slice(toSource(at), toSource(at + 1))
      })
    }
    // A paste or keystroke changes one range. Bound the prefix by the new
    // caret to distinguish deleting the first of two adjacent pictures.
    let left = 0
    while (left < caret && left < text.length && next[left] === text[left]) left++
    let end = text.length
    let after = next.length
    while (after > caret && end > left && next[after - 1] === text[end - 1]) { after--; end-- }
    return source.slice(0, toSource(left)) + next.slice(left, after) + source.slice(toSource(end))
  }
  return { text, images, toSource, toField, update }
}

/** Original physical line numbers, including blank lines, blocks and soft breaks. */
export function outlineLines(rows: readonly OutlineRow[], start = 0) {
  let line = start
  return rows.map((row) => {
    const at = line
    line += row.text.split('\n').length + row.blanks.length
    return at
  })
}

export type FoldState = [number, string][]
export function readFolds(rows: readonly OutlineRow[], saved: FoldState) {
  return new Set(saved.flatMap(([i, text]) => rows[i]?.text === text ? [rows[i]!.id] : []))
}
