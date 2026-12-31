/**
 * `[[双向链接]]`: parsing link targets, and resolving them to memos.
 *
 * The hard part is not the syntax but the resolution rule, because memos have no
 * titles to link to. The rule chosen here is:
 *
 * > `[[X]]` points at every memo that mentions `X` **in prose** — by tag, or as
 * > a substring of the body with all link markup removed — and never at the
 * > linking memo itself.
 *
 * The "with link markup removed" clause is what makes it behave. Without it,
 * two memos that both say `[[深度工作]]` would each contain the literal text
 * `深度工作`, so each would resolve as a target of the other's link and the two
 * would become mutual backlinks merely for pointing at the same thing. Stripping
 * the markup first means a link points at notes that *discuss* the topic, not at
 * notes that link to it.
 *
 * Resolution is computed on demand for one memo rather than as a whole-corpus
 * index. Backlinks are only ever asked for the note in focus, and a lazy scan is
 * O(n) against an index that would cost O(n·t·n) to build for a corpus most of
 * which nobody will ever open.
 *
 * @module @flomo/core/links
 */

import { insideInlineSpan, parseBlocks, proseText, type Block } from './blocks.ts'
import { flattenTokens, markupOf, tokenizeInline, type InlineToken } from './inline.ts'
import { outlineText } from './outline.ts'
import { hasTag } from './tags.ts'
import type { Memo } from './types.ts'

/**
 * The distinct link targets in a memo body, in first-appearance order.
 *
 * Runs over the body's prose only: `[[x]]` inside a fenced block is bracket
 * syntax in someone's snippet, not a link to a note. The walk is depth-first
 * over container marks, so a `[[link]]` inside bold resolves like a flat one.
 * @param content - the raw body.
 * @returns the targets, trimmed and without brackets.
 */
export function parseLinks(content: string): string[] {
  const seen = new Set<string>()
  for (const token of flattenTokens(tokenizeInline(proseText(content)))) {
    if (token.type === 'link') seen.add(token.value)
  }
  return [...seen]
}

/**
 * Rebuild a body's prose with every link blanked.
 *
 * Two jobs at once: it keeps link text out of the "does this memo discuss X"
 * test, and it drops fenced blocks so a snippet cannot match either.
 * @param content - the raw body.
 * @returns the prose with link targets replaced by a space.
 */
function withoutLinks(content: string): string {
  const prose = (tokens: InlineToken[]): string => tokens.map(t =>
    t.type === 'link' ? ' ' : t.children ? prose(t.children) : markupOf(t) ?? t.value).join('')
  return prose(tokenizeInline(proseText(content)))
}

/** A leading # or a trailing # can be part of an existing topic (e.g. C#). */
export function wikiDestination(target: string) {
  const name = target.split('|', 1)[0]!.trim()
  const at = name.indexOf('#')
  if (at <= 0 || !name.slice(at + 1).trim()) return { topic: name }
  return { topic: name.slice(0, at).trim(), heading: name.slice(at + 1).trim() }
}

/** Match rendered headings, including emphasis, without interpreting code samples as headings. */
export function headingLabel(source: string) {
  const label = (tokens: InlineToken[]): string => tokens.map(t =>
    t.children ? label(t.children) : t.type === 'tag' ? '#' + t.value : t.alias ?? t.value).join('')
  return label(tokenizeInline(source)).trim()
}

export function wikiHeadings(content: string): string[] {
  return parseBlocks(content).flatMap(b => b.type === 'heading' ? [headingLabel(b.text)] : [])
}

/** Anchors belong to individual lines of ordinary paragraphs only. */
export function wikiAnchor(line: string) {
  const match = /[ \t]+\^([a-zA-Z0-9-]{1,64})[ \t]*\r?$/.exec(line)
  if (!match || !line.slice(0, match.index).trim() || insideInlineSpan(line, match.index + 1)) return
  return { id: match[1]!, text: line.slice(0, match.index) }
}

export function wikiEmbed(line: string) {
  if (!/^ {0,3}!\[\[[^\[\]\n]+\]\]\s*$/.test(line)) return undefined
  const token = tokenizeInline(line.trim().slice(1))[0]
  if (token?.type === 'link' && token.value) return token
  return undefined
}

export function wikiParagraphs(content: string) {
  const lines = new Map<Block, number>()
  return parseBlocks(content, lines).flatMap(block => {
    if (block.type !== 'paragraph') return []
    const start = lines.get(block)!
    return block.text.split('\n').flatMap((line, i) => {
      if (!line.trim() || /^(?: {4}|\t| {0,3}\[\^[^\]]+\]:)/.test(line) || wikiEmbed(line)) return []
      const anchor = wikiAnchor(line)
      return [{ line: start + i, id: anchor?.id, text: anchor?.text ?? line }]
    })
  })
}

const equal = (a: string, b: string) => a.toLocaleLowerCase() === b.toLocaleLowerCase()
const blockMatch = (content: string, heading: string) => wikiParagraphs(content)
  .filter(part => part.id && equal('^' + part.id, heading))

/** Only display an unambiguous target. A section includes its subsections. */
export function wikiExcerpt(target: string, memos: readonly Memo[], excludeId?: string) {
  const matches = resolveLinkTarget(target, memos, excludeId)
  if (!matches.length) return { error: '未找到引用的原文' }
  if (matches.length > 1) return { error: '匹配到 ' + matches.length + ' 条笔记，请选择原文', candidates: matches }
  const memo = matches[0]!
  const content = outlineText(memo.content)
  const { heading } = wikiDestination(target)
  if (!heading) return { content, memo }
  if (heading.startsWith('^')) {
    const parts = blockMatch(content, heading)
    if (parts.length !== 1) return { error: '段落标识重复，请检查原文' }
    return { content: parts[0]!.text, memo }
  }
  const lines = new Map<Block, number>()
  const headings = parseBlocks(content, lines).filter(b => b.type === 'heading')
  const found = headings.filter(b => equal(headingLabel(b.text), heading))
  if (found.length !== 1) return { error: '标题无法唯一定位，请检查原文' }
  const first = found[0]!
  const next = headings.slice(headings.indexOf(first) + 1).find(b => b.level <= first.level)
  return { content: content.split('\n').slice(lines.get(first), next && lines.get(next)).join('\n').trimEnd(), memo }
}

/**
 * Whether one memo is a target of a link.
 * @param memo - the candidate.
 * @param target - the link target.
 * @returns true when the memo carries the tag, or mentions it in prose.
 */
export function matchesLinkTarget(memo: Memo, target: string): boolean {
  const { topic, heading } = wikiDestination(target)
  if (!topic) return false
  if (topic.startsWith('memo:')) {
    if (topic.slice(5) !== memo.id) return false
  } else if (!hasTag(memo, topic) && !withoutLinks(memo.content).toLocaleLowerCase().includes(topic.toLocaleLowerCase())) return false
  if (!heading) return true
  if (heading.startsWith('^')) return blockMatch(memo.content, heading).length > 0
  return wikiHeadings(memo.content).some(h => equal(h, heading))
}

/**
 * Every memo a link points at.
 * @param target - the link target.
 * @param memos - the corpus.
 * @param excludeId - a memo id to exclude, normally the linking memo's own.
 * @returns the matching memos, newest first.
 */
export function resolveLinkTarget(
  target: string,
  memos: readonly Memo[],
  excludeId?: string,
): Memo[] {
  const matches = memos.filter(
    (memo) => memo.id !== excludeId && matchesLinkTarget(memo, target),
  )
  matches.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
  return matches
}

/** One of a memo's outgoing links and where it lands. */
export interface OutgoingLink {
  /** The target as written, without brackets. */
  target: string
  /** The memos it resolves to, newest first. */
  matches: Memo[]
}

/**
 * A memo's outgoing links, each with its resolved targets.
 * @param memo - the memo.
 * @param memos - the corpus.
 * @returns the links, in the order they first appear.
 */
export function outgoingLinks(memo: Memo, memos: readonly Memo[]): OutgoingLink[] {
  return parseLinks(memo.content).map((target) => ({
    target,
    matches: resolveLinkTarget(target, memos, memo.id),
  }))
}

/** A memo that links to the one in focus. */
export interface Backlink {
  /** The linking memo. */
  source: Memo
  /** Which of its links landed here. */
  target: string
}

/**
 * The memos that link to this one.
 * @param memo - the memo in focus.
 * @param memos - the corpus.
 * @returns the backlinks, newest source first.
 */
export function backlinks(memo: Memo, memos: readonly Memo[]): Backlink[] {
  const found: Backlink[] = []

  for (const other of memos) {
    if (other.id === memo.id) continue
    for (const target of parseLinks(other.content)) {
      if (matchesLinkTarget(memo, target)) {
        found.push({ source: other, target })
        break
      }
    }
  }

  found.sort((a, b) => (a.source.createdAt < b.source.createdAt ? 1 : -1))
  return found
}
