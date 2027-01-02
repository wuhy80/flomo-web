import { proseText } from './blocks.ts'
import { flattenTokens, markupOf, tokenizeInline, type InlineToken } from './inline.ts'
import { outlineText } from './outline.ts'
import type { Memo } from './types.ts'

export interface IndexedBody {
  search: string
  prose: string
  links: string[]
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

/** Use identical normalization and Markdown semantics with and without a worker. */
export function indexBody(content: string): IndexedBody {
  const tokens = tokenizeInline(proseText(content))
  return { search: normalize(content), prose: prose(tokens).toLocaleLowerCase(), links: targets(tokens) }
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
