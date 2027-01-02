/**
 * Block structure: headings, paragraphs, lists, tasks, quotes, tables, rules
 * and fenced code — the block half of Markdown, plus flomo's own marks.
 *
 * flomo's body is mostly prose, but a notes app that cannot hold a snippet of
 * code or a checklist is missing something real. Blocks are the smallest
 * structure that makes that work without turning the editor into a rich-text
 * one.
 *
 * This module exists for a correctness reason as much as a rendering one. Tags
 * and links are extracted from the body, and a fenced block is **not prose**:
 * the `#include` in
 *
 * ~~~text
 * ```c
 * #include <stdio.h>
 * ```
 * ~~~
 *
 * is a preprocessor directive, not a tag, and `[[x]]` inside a snippet is bracket
 * syntax rather than a link. So the tag index, the link resolver and the renderer
 * all read the *same* block structure, exactly as they already shared one
 * tokenizer.
 *
 * @module @flomo/core/blocks
 */

import { galleryAt, type Gallery } from './gallery.ts'
import { FOOTNOTE_REFERENCE, INLINE_MATH, inlineCodeSpans, protectedInlineSpans } from './inline.ts'

/** Cell alignment of a table column; null when the separator did not ask for one. */
export type TableAlign = 'left' | 'center' | 'right' | null

/** One entry of a list, possibly a task, possibly carrying sub-items. */
export interface ListItem {
  /** The item's inline content. */
  text: string
  /** null when the item is not a task; otherwise whether its box is ticked. */
  task: boolean | null
  /**
   * The item's own line in the source body, counting from zero. A rendered
   * task box maps back to the `[ ]`/`[x]` it came from through this, so a
   * click can rewrite exactly that line.
   */
  line: number
  /** Sub-items indented under this one; the sub-list keeps its own flavour. */
  children?: { ordered: boolean; items: ListItem[] }
}

/** One structural run of a memo body. */
export type Block =
  /** Ordinary prose; inline marks may span newlines. */
  | { type: 'paragraph'; text: string }
  /** A run of `>` lines, with the markers stripped. */
  | { type: 'quote'; text: string }
  /** A fenced block. `{{language}}` is the info string, possibly empty. */
  | { type: 'code'; language: string; code: string }
  /** An ATX heading, `#` through `######`. */
  | { type: 'heading'; level: number; text: string }
  /** A horizontal rule. */
  | { type: 'hr' }
  /** A run of list lines, with nested items under their parent. */
  | { type: 'list'; ordered: boolean; items: ListItem[] }
  /** Adjacent image lines explicitly grouped by the author. */
  | ({ type: 'gallery' } & Gallery)
  /** A pipe table. All rows, including the header, have the same width. */
  | { type: 'table'; head: string[]; rows: string[][]; align: TableAlign[] }

/** Match the first line even when passed a whole live editor row. */
export function codeFence(line: string) {
  const math = /^ {0,3}\$\$(?:([^\n]+?)\$\$)?[ \t\r]*(?=\n|$)/.exec(line)
  if (math) return { marker: '$$', language: 'math', single: math[1] }
  const match = /^ {0,3}(`{3,}|~{3,})([^\n]*)/.exec(line)
  if (!match || (match[1]![0] === '`' && match[2]!.includes('`'))) return null
  return { marker: match[1]!, language: match[2]!.trim() }
}

function closesFence(line: string, marker: string) {
  if (marker === '$$') return /^ {0,3}\$\$[ \t\r]*$/.test(line)
  const close = /^ {0,3}(`{3,}|~{3,})[ \t\r]*$/.exec(line)
  return !!close && close[1]!.startsWith(marker)
}

const QUOTE = /^>[ \t]?([^\n]*)$/

// Strip only the quote levels that introduced this fence. A further ">" is
// literal sample text. Leaving the quote also ends an unfinished sample.
function unquote(line: string, depth: number) {
  let at = 0
  while (depth-- > 0) {
    if (line[at++] !== '>') return null
    if (line[at] === ' ' || line[at] === '\t') at++
  }
  return line.slice(at)
}

function lineEnd(source: string, start: number) {
  const end = source.indexOf('\n', start)
  return end < 0 ? source.length : end
}

// The block parser uses row numbers. Completion and selection use character
// offsets, so they can skip whole stretches of prose without splitting them.
// In either unit end is the next line's start (one past the final newline).
function readFence(lines: readonly string[] | string, start: number) {
  const endOfLine = typeof lines === 'string' ? lineEnd(lines, start) : start
  const line = typeof lines === 'string' ? lines.slice(start, endOfLine) : lines[start]!
  let depth = 0
  let at = 0
  while (line[at] === '>') {
    depth++
    at += line[at + 1] === ' ' || line[at + 1] === '\t' ? 2 : 1
  }
  const fence = codeFence(line.slice(at))
  if (!fence) return null
  let end = endOfLine + 1
  let closed = fence.single !== undefined
  const limit = typeof lines === 'string' ? lines.length + 1 : lines.length
  while (!closed && end < limit) {
    const last = typeof lines === 'string' ? lineEnd(lines, end) : end
    const next = unquote(typeof lines === 'string' ? lines.slice(end, last) : lines[end]!, depth)
    if (next === null) break
    closed = closesFence(next, fence.marker)
    end = last + 1
  }
  return { ...fence, start, end, closed, depth }
}

function codeBlock(lines: readonly string[], fence: NonNullable<ReturnType<typeof readFence>>) {
  const { start, end, depth, closed, single, language } = fence
  const code = single ?? lines.slice(start + 1, end - Number(closed)).map(line => unquote(line, depth)).join('\n')
  return { type: 'code' as const, code, language }
}

/** Source offsets always refer to the original text, including quote prefixes. */
function* fences(content: string) {
  const possible = /`{3}|~{3}|\$\$/g
  for (let match; (match = possible.exec(content));) {
    const start = content.lastIndexOf('\n', match.index) + 1
    const fence = readFence(content, start)
    if (!fence) {
      possible.lastIndex = lineEnd(content, start) + 1
      continue
    }
    possible.lastIndex = fence.end
    const end = fence.end - 1
    const inside = match.index + Math.min(3, fence.marker.length)
    const closing = content.slice(content.lastIndexOf('\n', end - 1) + 1, end)
    const outside = fence.closed ? end - closing.length + closing.trimEnd().length : fence.end
    yield { start, end, inside, outside, depth: fence.depth }
  }
}

/** Include both delimiters and exclude the following newline. */
export function* codeFenceRanges(content: string): Generator<[number, number]> {
  for (const { start, end } of fences(content)) yield [start, end]
}

/** Suppress completions inside a complete inline token. Its own opener
 * remains available, so typing inside a paired [[...]] still offers titles. */
export function insideInlineSpan(text: string, at: number) {
  const from = text.lastIndexOf('\n', at) + 1
  const to = text.indexOf('\n', at)
  return protectedInlineSpans(text.slice(from, to < 0 ? undefined : to), from)
    .some(([start, end]) => start < at && at < end)
}

/** Preserve source positions across quoted samples and display formulas. */
export function proseImageSpans(content: string): Array<[number, number]> {
  if (!content.includes('![')) return []
  const result: Array<[number, number]> = []
  let from = 0
  for (const [start, end] of codeFenceRanges(content)) {
    for (const span of protectedInlineSpans(content.slice(from, start), from, true)) result.push(span)
    from = end
  }
  return result.concat(protectedInlineSpans(content.slice(from), from, true))
}

function quoteEnd(lines: readonly string[], start: number) {
  let end = start
  while (end < lines.length) {
    const quoted = QUOTE.exec(lines[end]!)
    if (!quoted || (end !== start && calloutHeader(quoted[1]!))) break
    end = readFence(lines, end)?.end ?? end + 1
  }
  return end
}

/** Split only the literal blocks. Ordinary quotes keep inline formatting,
 * soft breaks and their source line numbers, even inside a callout. */
export function quoteParts(text: string) {
  const lines = text.split('\n')
  const parts: Array<{ line: number; type: 'text'; text: string } |
    { line: number; depth: number; type: 'code'; language: string; code: string }> = []
  let from = 0
  const flush = (end: number) => {
    if (end > from) parts.push({ line: from, type: 'text', text: lines.slice(from, end).join('\n') })
  }
  for (let i = 0; i < lines.length;) {
    const fence = readFence(lines, i)
    if (!fence) { i++; continue }
    flush(i)
    parts.push({ line: i, depth: fence.depth, ...codeBlock(lines, fence) })
    from = i = fence.end
  }
  flush(lines.length)
  return parts
}

/** Keep the raw header in quote.text so source offsets stay lossless. */
export function calloutHeader(line: string) {
  const m = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION|SUCCESS|QUESTION)\]([+-]?)[ \t]*(.*)\r?$/i.exec(line)
  if (!m) return null
  const title = m[3]!
  return { kind: m[1]!.toUpperCase(), collapsed: m[2] === '-', title, prefix: line.length - title.length }
}

/** An ATX heading, allowing optional closing hashes. */
const HEADING = /^ {0,3}(#{1,6})\s+(.+?)(?:\s+#+\s*)?\r?$/

/** A horizontal rule: three or more of one marker, spaces allowed. */
const HR = /^ {0,3}(?:(?:-\s*){3,}|(?:\*\s*){3,}|(?:_\s*){3,})$/

/** One list line: the indent, the marker, then the content. */
const LIST_ITEM = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/

/** A task box at the head of a list item's content. */
const TASK = /^\[([ xX])\](?:\s+(.*)|$)/

/** The renderer and editor must agree on where an item's editable text begins. */
export function parseListLine(line: string) {
  const match = LIST_ITEM.exec(line)
  if (match === null || HR.test(line)) return null
  const content = match[3] ?? ''
  const box = TASK.exec(content)
  return {
    indent: match[1] ?? '',
    marker: match[2] ?? '',
    task: box === null ? null : box[1] !== ' ',
    text: box === null ? content : box[2] ?? '',
  }
}

const TABLE_MARKS = new RegExp([
  /\\[\\|`\[$]|`+|\[\[[^\[\]\n]+\]\]/.source, INLINE_MATH.source, FOOTNOTE_REFERENCE.source, /\|/.source,
].join('|'), 'g')

/** Preserve spacing and escaped pipes for single-cell edits. */
export function splitTableCells(line: string): string[] {
  const cells: string[] = []
  const code = line.includes('`') ? new Map(inlineCodeSpans(line)) : null
  let from = 0
  // Ignore pipes inside complete code spans, formulas and links. An incomplete
  // marker must not hide the rest of the row while someone is typing.
  let match: RegExpExecArray | null
  while ((match = TABLE_MARKS.exec(line))) {
    if (match[0][0] === '`') {
      TABLE_MARKS.lastIndex = code?.get(match.index) ?? TABLE_MARKS.lastIndex
      continue
    }
    if (match[0] !== '|') continue
    cells.push(line.slice(from, match.index))
    from = match.index + 1
  }
  cells.push(line.slice(from))
  return cells
}

export function decodeTableCell(raw: string): string {
  return raw.trim().replace(/(\\+)\|/g, (_, slashes: string) => '\\'.repeat(Math.floor(slashes.length / 2)) + '|')
}

/** The next block may also contain a pipe. A short dash separator such
 * as "- | -" is the exception that overlaps with list syntax. */
function startsOtherBlock(line: string) {
  return HEADING.test(line) || QUOTE.test(line) || !!codeFence(line) ||
    (LIST_ITEM.test(line) && !/^[\s|:-]+$/.test(line))
}

/** A row can omit either outer pipe. Only a real delimiter counts: a line
 * containing a wiki alias, escaped pipe or formula alone is still prose. */
export function tableRowParts(line: string) {
  if (!line.includes('|') || startsOtherBlock(line)) return null
  const cells = splitTableCells(line)
  if (cells.length < 2) return null
  const prefix = cells[0]!.trim() ? '' : cells.shift() + '|'
  const suffix = cells.at(-1)!.trim() ? '' : '|' + cells.pop()
  if (!cells.length) return null
  const join = (values: readonly string[]) => {
    // An empty edge cell needs its own outer pipe, or the next edit would
    // turn the separator into a border and silently lose a column.
    const right = suffix || (values.at(-1)!.trim() ? '' : '|')
    // Preserve an edited literal backslash next to an unpadded delimiter.
    const body = values.map((value, i) => {
      if (i === values.length - 1 && !right) return value
      let end = value.length
      while (value[end - 1] === '\\') end--
      return (value.length - end) % 2 ? value + ' ' : value
    }).join('|')
    const left = prefix || (!values[0]!.trim() || startsOtherBlock(body) ? '|' : '')
    return left + body + right
  }
  return { cells, join }
}

/**
 * Whether a row is a table separator: every cell dashes with optional colons.
 * @param line - the raw line.
 * @returns true when the row can sit under a header row.
 */
export function isTableSeparator(line: string): boolean {
  if (!line.includes('|') || !/^[\s|:-]+$/.test(line)) return false
  return tableRowParts(line)?.cells.every(cell => /^:?-+:?$/.test(cell.trim())) ?? false
}

/**
 * The alignment one separator cell asks for.
 * @param cell - the separator cell.
 * @returns left, center, right, or null for plain dashes.
 */
function alignOf(cell: string): TableAlign {
  const left = cell.startsWith(':')
  const right = cell.endsWith(':')
  if (left && right) return 'center'
  if (right) return 'right'
  if (left) return 'left'
  return null
}

/** Classify raw source lines before editing. A selection may start in the
 * middle of a table or fence, where inspecting just the selection loses context. */
export function* markdownLines(content: string) {
  const lines = content.split('\n')
  const ranges = codeFenceRanges(content)
  let range = ranges.next()
  let offset = 0
  let galleryEnd = 0
  let inTable: boolean = false
  for (const [index, line] of lines.entries()) {
    while (!range.done && range.value[1] < offset) range = ranges.next()
    const fenced = !range.done && range.value[0] <= offset
    if (!fenced && index >= galleryEnd) galleryEnd = galleryAt(lines, index)?.end ?? 0
    const literal = fenced || index < galleryEnd
    const table: ReturnType<typeof tableRowParts> = !literal && (inTable || isTableSeparator(lines[index + 1] ?? '')) ? tableRowParts(line) : null
    inTable = !!table
    yield { line, offset, literal, table }
    offset += line.length + 1
  }
}

/** Source ranges used by the outline. Never treat lines in a code sample or table as nodes. */
export function outlineBlockAt(lines: readonly string[], start: number) {
  const line = lines[start] ?? ''
  const heading = HEADING.exec(line)
  if (heading) {
    const title = heading[2] ?? ''
    const hashes = heading[1] ?? '#'
    const offset = line.indexOf(title, line.indexOf(hashes) + hashes.length)
    return { type: 'heading' as const, level: hashes.length, title, offset }
  }
  const gallery = galleryAt(lines, start)
  if (gallery) return { type: 'block' as const, end: gallery.end }
  let end = start + 1
  if (QUOTE.test(line)) {
    end = quoteEnd(lines, start)
  } else if (codeFence(line)) {
    end = readFence(lines, start)!.end
  } else if (isTableSeparator(lines[end] ?? '') && tableRowParts(line)) {
    while (end < lines.length && tableRowParts(lines[end]!)) end++
  } else if (!HR.test(line)) return null
  return { type: 'block' as const, end }
}

/** Two trailing spaces and an indented continuation are a hard break within the item. */
export function listContinuation(lines: readonly string[], start: number, indent: string, text: string) {
  const prefix = indent + '  '
  let last = start
  while (text.endsWith('  ') && lines[last + 1]?.startsWith(prefix) &&
         !parseListLine(lines[last + 1]!) && !outlineBlockAt(lines, last + 1)) {
    text = text.slice(0, -2) + '\n' + lines[++last]!.slice(prefix.length)
  }
  return { text, last }
}

/**
 * Split a memo body into blocks.
 *
 * Unterminated fences run to the end of the body rather than being discarded:
 * a user mid-keystroke has an open fence, and eating their text would be a far
 * worse failure than displaying an unclosed block.
 * @param content - the raw body.
 * @returns the blocks, in order.
 */
export function parseBlocks(content: string, sourceLines?: Map<Block, number>): Block[] {
  const lines = content.split('\n')
  const blocks: Block[] = []
  let paragraph: string[] = []
  let paragraphStart = 0

  const flushParagraph = (): void => {
    if (paragraph.length === 0) return
    const block: Block = { type: 'paragraph', text: paragraph.join('\n') }
    sourceLines?.set(block, paragraphStart)
    blocks.push(block)
    paragraph = []
  }

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? ''

    if (QUOTE.test(line)) {
      flushParagraph()
      const end = quoteEnd(lines, index)
      const text = lines.slice(index, end).map(line => unquote(line, 1)).join('\n')
      const block: Block = { type: 'quote', text }
      sourceLines?.set(block, index)
      blocks.push(block)
      index = end - 1
      continue
    }
    const fence = readFence(lines, index)
    if (fence) {
      flushParagraph()
      const block = codeBlock(lines, fence)
      sourceLines?.set(block, index)
      blocks.push(block)
      index = fence.end - 1
      continue
    }

    const group = galleryAt(lines, index)
    if (group) {
      flushParagraph()
      blocks.push({ type: 'gallery', ...group.gallery })
      index = group.end - 1
      continue
    }

    const heading = HEADING.exec(line)
    if (heading !== null) {
      flushParagraph()
      const block: Block = { type: 'heading', level: (heading[1] ?? '#').length, text: heading[2] ?? '' }
      sourceLines?.set(block, index)
      blocks.push(block)
      continue
    }

    if (HR.test(line)) {
      flushParagraph()
      blocks.push({ type: 'hr' })
      continue
    }

    const header = isTableSeparator(lines[index + 1] ?? '') && tableRowParts(line)
    if (header) {
      flushParagraph()
      const headerLine = index
      const head = header.cells.map(decodeTableCell)
      const separators = tableRowParts(lines[index + 1]!)!.cells.map(decodeTableCell)
      let width = Math.max(head.length, separators.length)
      const rows: string[][] = []
      index += 2
      for (; index < lines.length; index += 1) {
        const row = tableRowParts(lines[index]!)
        if (!row) break
        const cells = row.cells.map(decodeTableCell)
        rows.push(cells)
        width = Math.max(width, cells.length)
      }
      // A hand-edited row may be wider than the header. A trip through
      // the table dialog must not silently discard its trailing values.
      while (head.length < width) head.push('')
      for (const row of rows) while (row.length < width) row.push('')
      const align = head.map((_, column) => alignOf(separators[column] ?? '---'))
      const block: Block = { type: 'table', head, rows, align }
      sourceLines?.set(block, headerLine)
      blocks.push(block)
      index -= 1
      continue
    }

    const listed = parseListLine(line)
    if (listed !== null) {
      flushParagraph()
      const baseIndent = listed.indent.length
      const ordered = /\d/.test(listed.marker)
      // One stack level per nesting depth: the root list, then one per indented
      // sub-list. A deeper line becomes a sub-list of the item above it; a
      // shallower one pops back; a flavour switch at the same depth or a dedent
      // past the root ends the list, and the outer loop re-reads the line.
      const stack: Array<{ indent: number; ordered: boolean; items: ListItem[] }> = [
        { indent: baseIndent, ordered, items: [] },
      ]
      for (; index < lines.length; index += 1) {
        const next = parseListLine(lines[index] ?? '')
        if (next === null) break
        const indent = next.indent.length
        const nextOrdered = /\d/.test(next.marker)
        if (indent < baseIndent) break
        let top = stack[stack.length - 1]
        while (stack.length > 1 && top !== undefined && indent < top.indent) {
          stack.pop()
          top = stack[stack.length - 1]
        }
        if (top === undefined) break
        const continuation = listContinuation(lines, index, next.indent, next.text)
        const item: ListItem = { text: continuation.text, task: next.task, line: index }
        if (indent > top.indent) {
          // A deeper line nests under the item just added. A flavour switch
          // while nesting is allowed: `1.` inside a `-` item is the author's
          // business.
          const last = top.items[top.items.length - 1]
          if (last === undefined) break
          const child: NonNullable<ListItem['children']> = { ordered: nextOrdered, items: [item] }
          last.children = child
          stack.push({ indent, ordered: nextOrdered, items: child.items })
          index = continuation.last
          continue
        }
        if (nextOrdered !== top.ordered) break
        top.items.push(item)
        index = continuation.last
      }
      index -= 1
      blocks.push({ type: 'list', ordered, items: stack[0]?.items ?? [] })
      continue
    }

    if (line.trim() === '') {
      flushParagraph()
      continue
    }

    if (!paragraph.length) paragraphStart = index
    paragraph.push(line)
  }

  flushParagraph()
  return blocks
}

/**
 * The body's prose, with fenced blocks removed.
 *
 * This is the input every inline-markup reader should use: what a tag or link
 * means in code is nothing. The text of headings, lists and tables *is* prose —
 * a `#tag` in a heading indexes like one in a paragraph.
 * @param content - the raw body.
 * @returns the prose lines joined by newlines.
 */
export function proseText(content: string): string {
  return blockProse(parseBlocks(content))
}

/** The index also needs headings, so use the same parse for both. */
export function blockProse(blocks: readonly Block[]): string {
  return blocks.flatMap((block) => {
    switch (block.type) {
      case 'code':
      case 'gallery':
      case 'hr':
        return []
      case 'table':
        return [block.head.join(' | '), ...block.rows.map((row) => row.join(' | '))]
      case 'quote':
        return quoteParts(block.text).flatMap(part => part.type === 'text' ? [part.text] : [])
      case 'list':
        return walkItems(block.items)
      default:
        return [block.text]
    }
  }).join('\n')
}

/** Flatten a (possibly nested) list's items into their text lines. */
function walkItems(items: readonly ListItem[]): string[] {
  return items.flatMap((item) => [
    item.text,
    ...(item.children !== undefined ? walkItems(item.children.items) : []),
  ])
}

/**
 * Whether an offset falls inside an open fence.
 *
 * Used to keep `#` completion out of code, so the field never offers a tag the
 * parser would refuse to record.
 * @param content - the field's value.
 * @param offset - the caret position.
 * @returns true when the caret sits inside code.
 */
export function isInsideFence(content: string, offset: number): boolean {
  return fenceDepthAt(content, offset) !== null
}

/** Number of enclosing quote markers, or null outside literal content. */
export function fenceDepthAt(content: string, offset: number) {
  const clamped = Math.max(0, Math.min(offset, content.length))
  // Most edits contain no possible opener before the caret. Avoid allocating
  // a string per line in that case. The parser still decides actual fences.
  if (content.lastIndexOf('```', clamped) < 0 && content.lastIndexOf('~~~', clamped) < 0 &&
      content.lastIndexOf('$$', clamped) < 0) return null
  // Include the entire caret line: a suffix may invalidate a closing marker.
  const after = content.indexOf('\n', clamped)
  for (const { inside, outside, depth } of fences(after < 0 ? content : content.slice(0, after))) {
    if (clamped >= inside && clamped < outside) return depth
  }
  return null
}
