import { codeFence, codeFenceRanges, markupOf, parseBlocks, proseImageSpans, tokenizeInline } from '@flomo/core'

interface Span { start: number; end: number }
export interface MediaImage extends Span { url: string; alt: string; width?: number }
export interface CodeSource extends Span { code: string; language: string; marker: string }

export function mediaImages(value: string): MediaImage[] {
  const images: MediaImage[] = []
  for (const [start, end] of proseImageSpans(value)) {
    const token = tokenizeInline(value.slice(start, end))[0]
    if (token?.type === 'image' && token.url) images.push({ start, end, url: token.url, alt: token.value, width: token.width })
  }
  return images
}

/** Keep offsets relative to the original document. One replacement per
 * occurrence, even if several gallery tiles use the same attachment. */
export function changeImages(value: string, images: MediaImage[], change: number | undefined | Map<number, string>) {
  if (typeof change === 'number' && (!Number.isInteger(change) || change < 48 || change > 4096)) return null
  const edits: (Span & { text: string })[] = []
  let at = 0
  const parts: string[] = []
  for (const image of images) {
    const { start, end, alt } = image
    const url = change instanceof Map ? change.get(start) ?? image.url : image.url
    const width = change instanceof Map ? image.width : change
    if (url === image.url && width === image.width) continue
    if (start < at) return null
    const text = markupOf({ type: 'image', value: alt, url, width })!
    const tokens = tokenizeInline(text)
    if (tokens.length !== 1 || tokens[0]?.type !== 'image' || tokens[0].url !== url) return null
    parts.push(value.slice(at, start), text)
    edits.push({ start, end, text })
    at = end
  }
  if (!edits.length) return null
  parts.push(value.slice(at))
  const position = (cursor: number) => {
    let delta = 0
    for (const edit of edits) {
      if (cursor <= edit.start) break
      if (cursor < edit.end) return edit.start + delta + Math.min(edit.text.length, cursor - edit.start)
      delta += edit.text.length - (edit.end - edit.start)
    }
    return cursor + delta
  }
  return { value: parts.join(''), position }
}

export function codeSources(value: string): CodeSource[] {
  const blocks: CodeSource[] = []
  for (const [start, end] of codeFenceRanges(value)) {
    const raw = value.slice(start, end)
    const fence = codeFence(raw)
    if (!fence || fence.marker === '$$') continue
    const token = parseBlocks(raw)[0]
    if (token?.type === 'code') blocks.push({ start, end, code: token.code, language: token.language, marker: fence.marker })
  }
  return blocks
}

/** Preserve opening whitespace, fence kind and extra closing characters.
 * A newly pasted example can contain a closing fence of its own. */
export function changeCode(value: string, block: CodeSource, code: string, language: string) {
  const { start, end, marker } = block
  const info = language.trim()
  const symbol = marker[0]!
  if (/[\r\n]/.test(info) || (symbol === '`' && info.includes('`'))) return null
  const raw = value.slice(start, end)
  const first = raw.split('\n', 1)[0]!
  const indent = first.slice(0, first.indexOf(marker))
  const original = first.slice(indent.length + marker.length)
  let size = marker.length
  for (const [line] of code.matchAll(/^ {0,3}(?:`{3,}|~{3,})[ \t]*$/gm)) {
    const text = line.trim()
    if (text[0] === symbol) size = Math.max(size, text.length + 1)
  }
  const next = symbol.repeat(size)
  const suffix = info === block.language ? original :
    (original.match(/^[ \t]*/)?.[0] || (info.startsWith(symbol) ? ' ' : '')) + info
  const opening = indent + next + suffix
  const last = raw.slice(raw.lastIndexOf('\n') + 1)
  const originalClose = last.trim()
  const closing = raw.includes('\n') && originalClose.startsWith(marker) && originalClose === symbol.repeat(originalClose.length)
    ? last.replace(originalClose, symbol.repeat(Math.max(originalClose.length, size))) : indent + next
  const replacement = opening + '\n' + code + '\n' + closing
  return { value: value.slice(0, start) + replacement + value.slice(end), caret: start + replacement.length }
}

/** Code must not trigger Markdown's list indentation or renumbering. */
export function codeKey(value: string, from: number, to: number, key: 'Enter' | 'Tab', shift: boolean) {
  const start = from ? value.lastIndexOf('\n', from - 1) + 1 : 0
  if (key === 'Enter') {
    const indent = value.slice(start, from).match(/^[ \t]*/)?.[0]
    if (!indent) return null
    return { value: value.slice(0, from) + '\n' + indent + value.slice(to), caret: from + indent.length + 1 }
  }
  if (from === to && !shift) return { value: value.slice(0, from) + '  ' + value.slice(to), caret: from + 2 }
  const last = value.indexOf('\n', from === to ? to : to - 1)
  const end = last < 0 ? value.length : last
  let caret = from
  let selectionEnd = to
  const text = value.slice(start, end).split('\n').map((line, index) => {
    const next = shift ? line.replace(/^(?: {1,2}|\t)/, '') : '  ' + line
    const delta = next.length - line.length
    if (!index) caret = Math.max(start, caret + delta)
    selectionEnd += delta
    return next
  }).join('\n')
  if (text === value.slice(start, end)) return null
  return { value: value.slice(0, start) + text + value.slice(end), caret, selectionEnd: Math.max(caret, selectionEnd) }
}
