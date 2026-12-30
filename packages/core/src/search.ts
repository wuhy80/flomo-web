/**
 * Querying, ranking and resurfacing memos.
 *
 * The "resurface" half is what makes flomo more than a text file: a daily
 * review that hands back a few old notes, and a random walk for browsing. Both
 * live here so the web app and the DSH plugin resurface the *same* notes on the
 * same day.
 *
 * @module @flomo/core/search
 */

import { parseBlocks, proseImageSpans, type ListItem } from './blocks.ts'
import { tagKey } from './tags.ts'
import { outlineText } from './outline.ts'
import { dayOf } from './time.ts'
import type { Memo } from './types.ts'

/** A search/filter request. All fields are optional and compose with AND. */
export interface SearchQuery {
  /** Case-insensitive substring to match against the body. */
  text?: string
  /** The feed explicitly opts into expressions. API consumers keep literal text matching. */
  expression?: MemoSearch
  /**
   * Tag to require, without the leading `#`. The tag's whole sub-tree counts:
   * `日记/2026/10` also matches a memo tagged `#日记/2026/10/08`, the way a
   * parent row in the sidebar shows everything filed under its branch.
   */
  tag?: string
  /** Restrict to memos created on this `YYYY-MM-DD` day. */
  day?: string
  /** Cap the result count. */
  limit?: number
}

function tagFilter(tag: string) {
  const needle = tagKey(tag)
  const branch = needle + '/'
  return (memo: Memo) => memo.tags.some(t => {
    const key = tagKey(t)
    return key === needle || key.startsWith(branch)
  })
}

export interface MemoSearch {
  matches(memo: Memo): boolean
  /** Positive text and tag terms, for highlighting visible passages only. */
  terms: readonly string[]
}

// Index structural flags lazily. Memo objects are owned by the unlocked
// session, not by a second long-lived map or a plaintext browser index.
type Flags = { source: string; image?: boolean; table?: boolean; todo?: boolean }
const flags = new WeakMap<Memo, Flags>()
function hasTask(items: ListItem[]): boolean {
  return items.some(item => item.task !== null || !!item.children && hasTask(item.children.items))
}
function has(memo: Memo, key: 'image' | 'table' | 'todo') {
  if (key === 'image' && memo.images?.length) return true
  let data = flags.get(memo)
  if (!data || data.source !== memo.content) {
    data = { source: memo.content }
    flags.set(memo, data)
  }
  if (key === 'image') return data.image ??= proseImageSpans(memo.content).length > 0
  if (data[key] === undefined) {
    const blocks = parseBlocks(memo.content)
    data.table = blocks.some(b => b.type === 'table')
    data.todo = blocks.some(b => b.type === 'list' && hasTask(b.items))
  }
  return !!data[key]
}

type Test = (memo: Memo, body: () => string) => boolean

/** Compile once per input. Space binds more tightly than OR. Invalid
 * expressions stay searchable as literal text, including unfinished syntax.
 * Never interpret user input as a regular expression. */
export function compileMemoSearch(input: string): MemoSearch | undefined {
  const query = input.trim()
  if (!query) return
  const terms = new Set<string>()
  function word(text: string, quoted: boolean, positive: boolean): Test {
    const key = text.toLocaleLowerCase()
    if (!quoted) {
      if (key.startsWith('#') && key.length > 1 && !key.slice(1).includes('#')) {
        if (positive) terms.add(key)
        return tagFilter(key.slice(1))
      }
      const kind = key.startsWith('has:') ? key.slice(4) : ''
      if (kind === 'image' || kind === 'table' || kind === 'todo') return memo => has(memo, kind)
      const date = /^(before|after):(\d{4}-\d\d-\d\d)$/.exec(key)
      if (date) {
        const day = date[2]!
        if (dayOf(new Date(day + 'T12:00:00')) === day) {
          return memo => date[1] === 'after' ? dayOf(memo.createdAt) > day : dayOf(memo.createdAt) < day
        }
      }
    }
    if (positive) terms.add(key)
    return (_, body) => body().includes(key)
  }

  let i = 0
  let count = 0
  function group(depth: number, positive: boolean): Test | undefined {
    if (depth > 24) return
    const alternatives: Test[][] = [[]]
    while (i < query.length) {
      if (/\s/.test(query[i]!)) { i++; continue }
      if (query[i] === ')') break
      const clause = alternatives.at(-1)!
      const or = query.slice(i, i + 2).toUpperCase() === 'OR' && /[\s()|]/.test(query[i + 2] ?? ' ')
      if (query[i] === '|' || or) {
        if (!clause.length) return
        alternatives.push([])
        i += or ? 2 : 1
        continue
      }
      if (++count > 128) return
      // A bare dash, negative numbers and command-line flags are ordinary text.
      const negate = query[i] === '-' && !/[\d\s\-)|]/.test(query[i + 1] ?? ' ')
      if (negate) i++
      const c = query[i]!
      let test: Test
      if (c === '(') {
        i++
        const child = group(depth + 1, positive !== negate)
        if (!child || query[i++] !== ')') return
        test = child
      } else if (c === '"' || c === '“') {
        const end = query.indexOf(c === '"' ? '"' : '”', i + 1)
        if (end <= i + 1) return
        test = word(query.slice(i + 1, end), true, positive !== negate)
        i = end + 1
      } else {
        const start = i
        // Preserve ordinary calls and URLs like fn(x) and /wiki/Name_(year).
        let parens = 0
        while (i < query.length && !/[\s|]/.test(query[i]!)) {
          if (query[i] === '(') parens++
          if (query[i] === ')') {
            if (!parens) break
            parens--
          }
          i++
        }
        if (start === i) return
        test = word(query.slice(start, i), false, positive !== negate)
      }
      clause.push(negate ? (memo, body) => !test(memo, body) : test)
    }
    if (!alternatives.at(-1)!.length) return
    return (memo, body) => alternatives.some(and => and.every(test => test(memo, body)))
  }

  const expression = group(0, true)
  if (!expression || i !== query.length) {
    const key = query.toLocaleLowerCase()
    return { terms: [key], matches: memo => outlineText(memo.content).toLocaleLowerCase().includes(key) }
  }
  return {
    terms: [...terms].sort((a, b) => b.length - a.length),
    matches(memo) {
      let normalized: string | undefined
      return expression(memo, () => normalized ??= outlineText(memo.content).toLocaleLowerCase())
    },
  }
}

/**
 * Filter and rank memos.
 *
 * `text` always uses case-insensitive literal matching. The optional feed
 * expression, tag subtree and day filters are applied alongside it.
 * @param memos - the corpus, any order.
 * @param query - the filter to apply.
 * @returns matching memos, newest first.
 */
export function searchMemos(
  memos: readonly Memo[],
  query: SearchQuery = {},
): Memo[] {
  const needle = query.text?.trim().toLocaleLowerCase()
  const matchesTag = query.tag ? tagFilter(query.tag) : undefined
  const results = memos.filter((memo) => {
    if (matchesTag && !matchesTag(memo)) return false
    if (query.day && dayOf(memo.createdAt) !== query.day) return false
    if (needle && !outlineText(memo.content).toLocaleLowerCase().includes(needle)) return false
    if (query.expression && !query.expression.matches(memo)) return false
    return true
  })
  results.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
  return query.limit !== undefined ? results.slice(0, query.limit) : results
}

/**
 * FNV-1a hash of a string, used to seed the daily review.
 * @param text - the seed material.
 * @returns a 32-bit unsigned seed.
 */
function hashSeed(text: string): number {
  let h = 2166136261
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}

/**
 * Build a deterministic PRNG.
 *
 * Determinism is the point: the daily review must hand back the same notes all
 * day, no matter how many times the page is reloaded.
 * @param seed - the 32-bit seed.
 * @returns a function yielding floats in `[0, 1)`.
 */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * Pick `count` memos at random, without replacement.
 * @param memos - the corpus.
 * @param count - how many to pick.
 * @param seed - deterministic seed; omit for true randomness.
 * @returns the chosen memos.
 */
export function pickRandom(
  memos: readonly Memo[],
  count: number,
  seed?: number,
): Memo[] {
  const pool = [...memos]
  const random = seed === undefined ? Math.random : mulberry32(seed)
  const taken: Memo[] = []
  const wanted = Math.min(count, pool.length)
  for (let i = 0; i < wanted; i += 1) {
    const index = Math.floor(random() * pool.length)
    const [picked] = pool.splice(index, 1)
    if (picked) taken.push(picked)
  }
  return taken
}

/** What the 每日回顾 draws from: a content filter, a time range and a count. */
export interface ReviewScope {
  /** `all` = 全部内容; `include` = 包含指定标签; `exclude` = 排除指定标签; `untagged` = 无标签. */
  tagMode: 'all' | 'include' | 'exclude' | 'untagged'
  /** The tag for include/exclude modes. */
  tag: string
  /** Time range in months; `null` = 全部时间. flomo offers 1/3/6/12. */
  months: number | null
  /** Notes per day. flomo offers 4/8/12/16/20/24. */
  count: number
}

/** flomo's default: 全部内容 + 全部时间 + 8 条/天. */
export const DEFAULT_REVIEW_SCOPE: ReviewScope = {
  tagMode: 'all',
  tag: '',
  months: null,
  count: 8,
}

/**
 * The daily review: a stable set of older notes for a given day.
 *
 * Memos from the last two days are excluded, since the point of a review is to
 * meet something you have already half-forgotten. There is deliberately no
 * fallback to the whole corpus: a vault with nothing old enough returns an
 * empty list, and both callers say so rather than passing off today's notes as
 * a rediscovery.
 *
 * The set is stable for a given day, and so is its order — newest first.
 *
 * @param memos - the corpus.
 * @param scope - what the review draws from: content filter, time range, count.
 * @param dayKey - the `YYYY-MM-DD` day to seed from.
 * @param now - reference instant, for the recency exclusion.
 * @returns the chosen memos, newest first, possibly empty.
 */
export function dailyReview(
  memos: readonly Memo[],
  scope: ReviewScope = DEFAULT_REVIEW_SCOPE,
  dayKey: string = dayOf(new Date()),
  now: Date = new Date(),
): Memo[] {
  // 回顾过往: notes from the last two days are not worth resurfacing yet.
  const recencyCutoff = new Date(now.getTime() - 2 * 86_400_000).toISOString()
  let eligible = memos.filter((memo) => memo.createdAt < recencyCutoff)

  if (scope.tagMode === 'include' && scope.tag !== '') {
    eligible = eligible.filter((memo) => memo.tags.includes(scope.tag))
  } else if (scope.tagMode === 'exclude' && scope.tag !== '') {
    eligible = eligible.filter((memo) => !memo.tags.includes(scope.tag))
  } else if (scope.tagMode === 'untagged') {
    eligible = eligible.filter((memo) => memo.tags.length === 0)
  }

  if (scope.months !== null && scope.months > 0) {
    const timeCutoff = new Date(
      now.getFullYear(),
      now.getMonth() - scope.months,
      now.getDate(),
    ).toISOString()
    eligible = eligible.filter((memo) => memo.createdAt >= timeCutoff)
  }

  const picked = pickRandom(eligible, scope.count, hashSeed(dayKey + scope.tagMode + scope.tag + String(scope.months)))

  // Returned newest first. The draw is random, so without this the day headings
  // the feed adds around these notes appear in an order that reads as a bug —
  // 10月1日, then 9月27日, then 10月4日.
  picked.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
  return picked
}

/**
 * One memo at random for the "random walk" view.
 * @param memos - the corpus.
 * @param exclude - ids to avoid, so consecutive draws feel like a walk.
 * @returns a single memo, or `null` when the corpus is empty.
 */
export function randomWalk(memos: readonly Memo[], exclude: readonly string[] = []): Memo | null {
  const skip = new Set(exclude)
  const pool = memos.filter((memo) => !skip.has(memo.id))
  const usable = pool.length > 0 ? pool : memos
  if (usable.length === 0) return null
  return usable[Math.floor(Math.random() * usable.length)] ?? null
}
