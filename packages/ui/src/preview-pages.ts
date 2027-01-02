import { headingLabel, parseBlocks, parseListLine, type Block } from '@flomo/core'
import { footnotes, numberFootnotes, type Footnote } from './footnotes.ts'
import type { LiveRow } from './markdown-live.ts'

export interface PreviewPage {
  content: string
  firstLine: number
  /** Chunks of the same list share one physical ol/ul, including its numbering. */
  list?: 'ol' | 'ul'
  continuation?: boolean
}

const size = 48

function marker(row: LiveRow) {
  if (!row.prefix) return
  if (row.number !== undefined) return 'ol'
  return /^[-*+]$/.test(row.source[row.indent]!) ? 'ul' : undefined
}

// "- | -" may start a table when read alone, yet be consumed as another
// bullet inside a list. Keep both neighbouring runs in the parser's scope.
function ambiguousTable(row?: LiveRow) {
  if (!row || row.prefix || !row.source.includes('|')) return false
  const end = row.source.indexOf('\n')
  return end > 0 && !!parseListLine(row.source.slice(0, end))
}

/** Only cut before another sibling of the root. An unusual nested marker
 * switch can end the list early in parseBlocks. Leave those runs intact. */
function listCuts(rows: readonly LiveRow[], start: number, end: number, value: string,
  page: number, prior?: PreviewDocument) {
  const cuts: number[] = []
  const stack = [rows[start]!]
  let last = start
  // Absorb a single insertion/deletion in its own group so it won't move
  // every following boundary. A hint can only select a valid root sibling.
  const nextBoundary = () => {
    if (!prior) return
    const current = prior.pages[page + cuts.length]
    const next = prior.pages[page + cuts.length + 1]
    if (!current?.list || !next?.continuation) return
    const at = rows[last]!.start + current.content.length + 1
    const delta = value.length - prior.length
    if (delta && value.startsWith(next.content, at + delta)) return at + delta
    if (value.startsWith(next.content, at) || value.startsWith(current.content, rows[last]!.start)) return at
    return
  }
  let boundary = nextBoundary()
  for (let i = start + 1; i < end; i++) {
    const row = rows[i]!
    while (stack.length && stack.at(-1)!.indent > row.indent) stack.pop()
    const parent = stack.at(-1)
    if (!parent) return []
    if (row.indent > parent.indent) stack.push(row)
    else if (marker(parent) !== marker(row)) return []
    else if (stack.length === 1 && (boundary === undefined ? i - last >= size
      : i - last >= size / 2 && (row.start >= boundary || i - last >= size * 1.5))) {
      cuts.push(i)
      last = i
      boundary = nextBoundary()
    }
  }
  return cuts
}

/** Empty rows inside fences, tables, hard breaks and galleries are never
 * exposed as live rows. Keep indented footnote continuations together too. */
export function previewPages(value: string, rows: readonly LiveRow[], prior?: PreviewDocument): PreviewPage[] {
  if (rows.length < 160) return [{ content: value, firstLine: 0 }]
  const pages: PreviewPage[] = []
  let start = 0
  const flush = (end: number, list?: PreviewPage['list'], continuation = false) => {
    if (start === end) return
    const first = rows[start]!
    const content = value.slice(first.start, rows[end - 1]!.end)
    pages.push({ firstLine: first.line, content, ...(list && { list, continuation }) })
    start = end
  }
  const notes = value.includes('[^') && value.includes(']:')
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]!
    const list = marker(row)
    if (list) {
      let end = i + 1
      while (end < rows.length && marker(rows[end]!)) end++
      if (end - i > size && !ambiguousTable(rows[i - 1]) && !ambiguousTable(rows[end])) {
        const cuts = listCuts(rows, i, end, value, pages.length + Number(i > start), prior)
        if (cuts.length) {
          flush(i)
          for (const cut of cuts) flush(cut, list, start !== i)
          flush(end, list, true)
        }
      }
      i = end - 1
    } else if (i - start >= size - 1 && row.source === '' && i + 1 < rows.length) {
      if (notes && /^(?:\s*$| {4}| {0,3}\t)/.test(rows[i + 1]!.source)) continue
      flush(i + 1)
    }
  }
  flush(rows.length)
  return pages
}

export interface ParsedPreview {
  parts: (Block | Footnote)[]
  notes?: ReturnType<typeof footnotes>
  originals?: Map<Footnote, string>
  headings: { title: string; index: number }[]
}

function parsePage(content: string): ParsedPreview {
  const blocks = parseBlocks(content)
  const originals = content.includes('[^') ? new Map<Footnote, string>() : undefined
  const notes = originals ? footnotes(blocks, undefined, originals) : undefined
  const parts = notes?.parts ?? blocks
  const headings = parts.flatMap((part, index) =>
    part.type === 'heading' ? [{ title: headingLabel(part.text), index }] : [])
  return { parts, notes, originals, headings }
}

interface PreviewDocument {
  length: number
  pages: (PreviewPage & { parsed: ParsedPreview })[]
  notes: {
    definitions: Map<string, Footnote>
    owners: Map<string, Footnote>
    references: Set<string>
  }
  headings: { title: string; id: string }[]
}

/** Per-editor, bounded to the last committed revision. Only changed pages
 * are parsed. Merge their small indexes without renumbering cached objects. */
export function previewDocument(value: string, rows: readonly LiveRow[], prior?: PreviewDocument): PreviewDocument {
  const definitions = new Map<string, Footnote>()
  const owners = new Map<string, Footnote>()
  const references = new Set<string>()
  const headings: PreviewDocument['headings'] = []
  const pages = previewPages(value, rows, prior).map((page, i) => {
    const old = prior?.pages[i]
    const parsed = old?.content === page.content ? old.parsed : parsePage(page.content)
    if (parsed.notes) {
      for (const label of parsed.notes.references) references.add(label)
      for (const [label, note] of parsed.notes.definitions) {
        if (definitions.has(label)) continue
        owners.set(label, note)
        definitions.set(label, { ...note, number: 0 })
      }
    }
    for (const { title, index } of parsed.headings) headings.push({ title, id: i + '-' + index })
    return { ...page, parsed }
  })
  numberFootnotes(definitions, references)
  const known = prior && [...prior.notes.references]
  const sameNotes = prior && prior.notes.definitions.size === definitions.size &&
    known?.length === references.size && [...references].every((label, i) => known[i] === label) &&
    [...owners].every(([label, note]) => prior.notes.owners.get(label) === note &&
      prior.notes.definitions.get(label)?.number === definitions.get(label)!.number)
  const sameHeadings = prior && prior.headings.length === headings.length &&
    headings.every((h, i) => prior.headings[i]!.title === h.title && prior.headings[i]!.id === h.id)
  return { length: value.length, pages, notes: sameNotes ? prior.notes : { definitions, owners, references },
    headings: sameHeadings ? prior.headings : headings }
}
