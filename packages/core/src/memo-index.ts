import { blockProse, parseBlocks, proseText, type Block } from './blocks.ts'
import { flattenTokens, markupOf, tokenizeInline, type InlineToken } from './inline.ts'
import { outlineText } from './outline.ts'
import type { Memo } from './types.ts'

export interface IndexedBody {
  search: string
  prose: string
  links: string[]
  headings?: string[]
}

type Cached = Partial<IndexedBody> & { content: string }
const cache = new WeakMap<Memo, Cached>()

function entry(memo: Memo) {
  let item = cache.get(memo)
  if (!item || item.content !== memo.content) {
    item = { content: memo.content }
    cache.set(memo, item)
  }
  return item
}

const normalize = (source: string) => outlineText(source).toLocaleLowerCase()

function prose(tokens: InlineToken[]): string {
  return tokens.map(t => t.type === 'link' ? ' ' : t.children ? prose(t.children) : markupOf(t) ?? t.value).join('')
}

function targets(tokens: InlineToken[]): string[] {
  const seen = new Set<string>()
  for (const token of flattenTokens(tokens)) if (token.type === 'link') seen.add(token.value)
  return [...seen]
}

/** Match rendered headings including emphasis, ignoring headings inside code. */
export function headingLabel(source: string) {
  const label = (tokens: InlineToken[]): string => tokens.map(t =>
    t.children ? label(t.children) : t.type === 'tag' ? '#' + t.value : t.alias ?? t.value).join('')
  return label(tokenizeInline(source)).trim()
}

function titles(blocks: Block[]) {
  const result: string[] = []
  for (const block of blocks) if (block.type === 'heading') result.push(headingLabel(block.text))
  return result
}

export function wikiHeadings(content: string) {
  return titles(parseBlocks(content))
}

export function memoHeadings(memo: Memo): readonly string[] {
  return entry(memo).headings ??= wikiHeadings(memo.content)
}

/** Use identical normalization and Markdown semantics with and without a worker. */
export function indexBody(content: string): IndexedBody {
  const blocks = parseBlocks(content)
  const tokens = tokenizeInline(blockProse(blocks))
  return { search: normalize(content), prose: prose(tokens).toLocaleLowerCase(), links: targets(tokens), headings: titles(blocks) }
}

export function needsIndex(memo: Memo) {
  const body = cache.get(memo)
  return body?.content !== memo.content || body.prose === undefined || body.search === undefined || !body.links
}

/** A late response must never change a replacement memo's search results. */
export function acceptIndex(memo: Memo, source: string, result: IndexedBody) {
  if (memo.content === source) cache.set(memo, { content: source, ...result })
}

export function searchBody(memo: Memo) {
  return entry(memo).search ??= normalize(memo.content)
}

export function linkProse(memo: Memo) {
  return entry(memo).prose ??= prose(tokenizeInline(proseText(memo.content))).toLocaleLowerCase()
}

export function parseLinks(content: string) {
  return content.includes('[[') ? targets(tokenizeInline(proseText(content))) : []
}

export function memoLinks(memo: Memo) {
  return entry(memo).links ??= parseLinks(memo.content)
}
