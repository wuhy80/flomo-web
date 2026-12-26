import {
  addressOf, dayOf, findAddress, flattenTokens, nodeRef, outlineText, parseLinks, parseTags, proseText,
  readNodeRef, readOutline, tagKey, tokenizeInline,
} from '@flomo/core'
import type { Memo, NodeAddress, OutlineRow } from '@flomo/core'
import { diaryDayOf, diaryTagOf } from './views.ts'
import { diarySources } from './diary-review.ts'
import type { Bookmark } from './diary-review.ts'
import type { EditorDrafts } from './editor-drafts.ts'
import { outlineLines, outlinePreview } from './outline-display.ts'

export type Destination = NodeAddress & { match?: string }
export interface JournalDay {
  day: string
  rows: OutlineRow[]
  text: string
  summary: string
  done: number
  tasks: number
  tags: string[]
  topics: string[]
  draft: boolean
}

export function journalDays(entries: ReadonlyMap<string, string>, drafts?: EditorDrafts, include?: (day: string) => boolean): JournalDay[] {
  const days: JournalDay[] = []
  for (const [day, raw] of entries) {
    if (include && !include(day)) continue
    const { rows } = readOutline(raw, '#' + diaryTagOf(day))
    if (!rows.length) continue
    const body = rows.map(r => r.text).join('\n')
    const summary = rows.filter(r => r.kind !== 'block').slice(0, 3).map(r => outlinePreview(r).label)
      .join(' · ') || rows[0]!.text.slice(0, 90)
    const draft = drafts?.get('diary:' + day)
    days.push({
      day, rows, summary,
      text: proseText(outlineText(body)).replace(/!\[[^\]]*\]\([^)]+\)(?:\{width=\d+\})?|@\[.*?\]|https?:\/\/\S+/g, ' '),
      done: rows.filter(r => r.task === true).length,
      tasks: rows.filter(r => r.task !== null).length,
      tags: parseTags(raw).filter(tag => !diaryDayOf(tag)),
      topics: parseLinks(raw),
      draft: !!draft && !draft.submitted && draft.value === raw,
    })
  }
  return days.sort((a, b) => b.day.localeCompare(a.day))
}

export function isAnniversary(candidate: string, day: string) {
  return candidate < day && candidate.slice(4) === day.slice(4)
}

export function annualReview(entries: readonly JournalDay[], year: string) {
  const days = entries.filter(e => e.day.startsWith(year + '-'))
  const months = Array<number>(12).fill(0)
  let done = 0, tasks = 0, letters = 0
  for (const entry of days) {
    months[Number(entry.day.slice(5, 7)) - 1]!++
    tasks += entry.tasks
    done += entry.done
    letters += entry.text.replace(/\s/g, '').length
  }
  return { days, done, tasks, letters, months }
}

/** Leave the chart and navigation usable while segmenting a long year of text. */
export async function annualKeywords(days: readonly JournalDay[], signal: AbortSignal) {
  const words = new Map<string, number>()
  const segmenter = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter('zh', { granularity: 'word' }) : null
  const stop = new Set('今天 昨天 明天 这个 那个 然后 一下 一个 什么 我们 还是 因为 所以 没有 可以 已经 自己 觉得 需要 有些 开始 时候 就是 继续 时间 记录 日记 计划 the and with this that'.split(' '))
  let start = performance.now()
  for (const entry of days) {
    if (signal.aborted) return []
    const terms = new Set([...entry.tags, ...entry.topics])
    const plain = entry.text.replace(/#\S+|\[\[.*?\]\]/g, ' ')
    if (segmenter) for (const token of segmenter.segment(plain)) {
      const word = token.segment.toLocaleLowerCase()
      if (token.isWordLike && /^[\p{L}]{2,16}$/u.test(word) && !stop.has(word)) terms.add(word)
      if (performance.now() - start > 10) {
        await new Promise(resolve => setTimeout(resolve, 0))
        if (signal.aborted) return []
        start = performance.now()
      }
    }
    for (const term of terms) words.set(term, (words.get(term) ?? 0) + 1)
  }
  return [...words].sort((a, b) => b[1] - a[1]).slice(0, 10)
}

export interface JournalResult extends Bookmark { snippet: string; match?: string; stale?: boolean }
export function journalSearch(days: readonly JournalDay[], input: string, completed = false) {
  const query = input.trim().toLocaleLowerCase()
  if (!query && !completed) return []
  const result: JournalResult[] = []
  for (const { day, rows } of days) rows.forEach((row, at) => {
    if (completed && row.task !== true) return
    const body = row.text + (row.annotation?.note ? '\n备注 · ' + row.annotation.note : '')
    const pos = body.toLocaleLowerCase().indexOf(query)
    if (pos < 0) return
    const begin = Math.max(0, pos - 38), end = pos + Math.max(query.length, 88)
    const snippet = (begin ? '…' : '') + body.slice(begin, end) + (end < body.length ? '…' : '')
    result.push({ ...addressOf(day, rows, at), title: outlinePreview(row).label, snippet, match: input.trim() })
  })
  return result
}

export function resolveStars(days: readonly JournalDay[], bookmarks: Bookmark[]) {
  const dates = new Map(days.map(e => [e.day, e.rows]))
  return bookmarks.map((star): JournalResult => {
    const rows = dates.get(star.day)
    const row = rows?.[findAddress(rows, star)]
    return { ...star, snippet: row ? outlinePreview(row).label : star.title, stale: !row }
  })
}

/** Convert the physical line in a Markdown textarea into a stable diary address. */
export function diaryLine(day: string, value: string, line: number) {
  const { rows, before } = readOutline(value, '#' + diaryTagOf(day))
  const lines = outlineLines(rows, before.length)
  const at = rows.findIndex((row, i) => line >= lines[i]! && line < lines[i]! + row.text.split('\n').length)
  if (at < 0 || !rows[at]!.text.trim()) return null
  return { rows, at, address: addressOf(day, rows, at), title: outlinePreview(rows[at]!).label }
}

/** Only invoked when the author opens a paragraph menu. Never index code samples. */
export function referencesTo(target: NodeAddress, rows: readonly OutlineRow[], memos: readonly Memo[], drafts?: EditorDrafts) {
  const candidates = diarySources(memos, drafts)
  candidates.set(target.day, '')
  const hits: Bookmark[] = []
  const prefix = '@[diary:' + target.day + ':'
  for (const [day, source] of candidates) {
    if (day !== target.day && !source.includes(prefix)) continue
    const sourceRows = day === target.day ? rows : readOutline(source, '#' + diaryTagOf(day)).rows
    sourceRows.forEach((row, at) => {
      if (row.kind === 'block' || !((row.text + row.tail).includes(prefix))) return
      for (const t of flattenTokens(tokenizeInline(row.text + row.tail))) {
        if (t.type !== 'memoref') continue
        const link = readNodeRef(t.value)
        if (link?.day !== target.day || link.token !== target.token || findAddress(rows, link) !== target.at) continue
        const address = addressOf(day, sourceRows, at)
        if (nodeRef(address) !== nodeRef(target)) hits.push({ ...address, title: outlinePreview(row).label })
        break
      }
    })
  }
  return hits.sort((a, b) => b.day.localeCompare(a.day))
}

export function memoDay(memo: Memo) {
  return memo.tags.map(diaryDayOf).find(Boolean) ?? dayOf(memo.createdAt)
}

export interface WalkFilter { year: string; month: string; tag: string }
export function walkPool(memos: readonly Memo[], filter: WalkFilter) {
  const tag = tagKey(filter.tag)
  return memos.filter(memo => {
    const day = memoDay(memo)
    return (!filter.year || day.slice(0, 4) === filter.year) && (!filter.month || day.slice(5, 7) === filter.month) &&
      (!tag || memo.tags.some(t => tagKey(t) === tag || tagKey(t).startsWith(tag + '/')))
  })
}
