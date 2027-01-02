import { codeFence, codeFenceRanges, flattenTokens, isInsideFence, quoteParts, tokenizeInline } from '@flomo/core'
import type { Block, ListItem } from '@flomo/core'
import type { LiveRow } from './markdown-live.ts'

export const definition = /^ {0,3}\[\^([^\s\[\]]{1,80})\]:[ \t]*([^\r\n]*)\r?$/
const continuation = /^(?: {4}| {0,3}\t)/

/** Read only indented prose. A blank separates paragraphs if another
 * continuation follows. Keep the physical position of the first word for
 * definitions whose text starts on a later line. */
function readDefinition(line: string, at: number, get: (index: number) => string | undefined) {
  const match = definition.exec(line)
  if (!match) return undefined
  const body = match[2]!
  const lines = body ? [body] : []
  let first = at
  let column = line.length - body.length - Number(line.endsWith('\r'))
  let end = at
  for (let index = at + 1; ; index++) {
    const next = get(index)
    if (next === undefined || next.includes('\n')) break
    if (!next.trim()) continue
    const indent = continuation.exec(next)
    if (!indent) break
    const text = next.slice(indent[0].length).replace(/\r$/, '')
    if (codeFence(text)) break
    if (!lines.length) {
      first = index
      column = indent[0].length
    } else if (index > end + 1) lines.push('')
    lines.push(text)
    end = index
  }
  if (lines.length) return { label: match[1]!, text: lines.join('\n'), first, column, end }
  return undefined
}

export function liveFootnotes(rows: readonly LiveRow[]) {
  const notes = new Map<string, { start: number; text: string }>()
  const get = (index: number) => rows[index]?.prefix ? undefined : rows[index]?.source
  for (let i = 0; i < rows.length; i++) {
    const result = readDefinition(rows[i]!.source, i, get)
    if (!result || notes.has(result.label)) continue
    notes.set(result.label, { start: rows[result.first]!.start + result.column, text: result.text })
    i = result.end
  }
  return notes
}

/** Insert a reference after the selection, keeping the note outside any
 * unfinished code sample at the end of the document. */
export function insertFootnote(value: string, at: number) {
  if (isInsideFence(value, at)) return null
  const used = new Set(Array.from(value.matchAll(/\[\^(\d+)\]/g), m => m[1]))
  let n = 1
  while (used.has(String(n))) n++
  const ref = '[^' + n + ']'
  const body = value.slice(0, at) + ref + value.slice(at)
  // A diary's trailing date must remain at the edge of the document.
  const date = /(?:^|\n)(#日记\/\d{4}\/\d{2}\/\d{2})\s*$/.exec(body)
  const stop = isInsideFence(body, body.length) ? [...codeFenceRanges(body)].at(-1)![0]
    : date ? body.indexOf('#', date.index) : body.length
  const before = body.slice(0, stop)
  const gap = before.endsWith('\n\n') ? '' : before.endsWith('\n') ? '\n' : '\n\n'
  const next = before + gap + ref + ': '
  return { value: next + (stop < body.length ? '\n' + body.slice(stop) : ''), caret: next.length }
}

export interface Footnote {
  type: 'footnote'
  label: string
  text: string
  number: number
}

/** Only paragraphs can define a footnote. Keep definitions on their original
 * lines so task and image controls continue to address the source in order. */
export function footnotes(blocks: Block[], sourceLines?: Map<Block, number>, originals?: Map<Footnote, string>) {
  const parts: (Block | Footnote)[] = []
  const definitions = new Map<string, Footnote>()
  const references = new Set<string>()
  const scan = (text: string) => {
    if (!text.includes('[^')) return
    for (const token of flattenTokens(tokenizeInline(text))) {
      if (token.type === 'footnote') references.add(token.value)
    }
  }
  const list = (items: ListItem[]) => {
    for (const item of items) {
      scan(item.text)
      if (item.children) list(item.children.items)
    }
  }
  for (let index = 0; index < blocks.length; index++) {
    const block = blocks[index]!
    if (block.type === 'paragraph' && block.text.includes(']:')) {
      // The block parser splits at blank lines. Rejoin adjacent prose only
      // while a continued paragraph is possible, never across a list or fence.
      const lines = block.text.split('\n')
      const first = sourceLines?.get(block)
      while (index + 1 < blocks.length) {
        const next = blocks[index + 1]!
        if (next.type !== 'paragraph' || !continuation.test(next.text)) break
        const offset = sourceLines?.get(next)
        const gap = first !== undefined && offset !== undefined ? offset - first - lines.length : 1
        for (let i = 0; i < gap; i++) lines.push('')
        for (const line of next.text.split('\n')) lines.push(line)
        index++
      }
      const get = (i: number) => lines[i]
      let pending: string[] = []
      const paragraph = (text: string, at: number) => {
        const part: Block = { type: 'paragraph', text }
        if (first !== undefined) sourceLines?.set(part, first + at)
        parts.push(part)
      }
      const flush = (end: number) => {
        if (pending.length) paragraph(pending.join('\n'), end - pending.length)
        pending = []
      }
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i]!
        if (!line) { flush(i); continue }
        const match = readDefinition(line, i, get)
        if (!match) {
          pending.push(line)
          scan(line)
          continue
        }
        flush(i)
        // A duplicate must stay visible, but its label isn't another
        // citation of the first definition.
        if (definitions.has(match.label)) {
          paragraph(lines.slice(i, match.end + 1).join('\n'), i)
          scan(match.text)
          i = match.end
          continue
        }
        const note: Footnote = { type: 'footnote', label: match.label, text: match.text, number: 0 }
        originals?.set(note, lines.slice(i, match.end + 1).join('\n'))
        i = match.end
        definitions.set(note.label, note)
        parts.push(note)
        scan(note.text)
      }
      flush(lines.length)
    } else {
      parts.push(block)
      if (block.type === 'list') list(block.items)
      else if (block.type === 'table') {
        block.head.forEach(scan)
        block.rows.forEach(row => row.forEach(scan))
      } else if (block.type === 'quote' && block.text.includes('[^')) {
        for (const part of quoteParts(block.text)) if (part.type === 'text') scan(part.text)
      } else if ('text' in block) scan(block.text)
    }
  }
  numberFootnotes(definitions, references)
  return { parts, definitions, references }
}

/** Number in first-citation order, then append uncited definitions. */
export function numberFootnotes(definitions: Map<string, Footnote>, references: Set<string>) {
  let number = 0
  for (const label of references) {
    const note = definitions.get(label)
    if (note) note.number = ++number
  }
  for (const note of definitions.values()) if (!note.number) note.number = ++number
}
