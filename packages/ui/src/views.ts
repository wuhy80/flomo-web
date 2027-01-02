/**
 * The navigation model shared by the sidebar and the app shell.
 *
 * @module @flomo/ui/views
 */

import { absoluteDayLabel, hasTag } from '@flomo/core'
import type { Memo } from '@flomo/core'

/** Legacy days may have several entries. Open, restore and save the earliest one. */
export function diaryFor(memos: readonly Memo[], tag: string): Memo | undefined {
  let first: Memo | undefined
  for (const memo of memos) {
    if (!hasTag(memo, tag)) continue
    // A conflict copy carries the same creation date and tags as the original.
    if (!first || first.conflictOf === memo.id ||
        (memo.conflictOf !== first.id && memo.createdAt < first.createdAt)) first = memo
  }
  return first
}

/**
 * The tag of one day's diary, `2026-10-08` becoming `日记/2026/10/08`.
 *
 * The 日记 button jumps to this tag's view; the memo carrying it is the day's
 * diary, created on first visit — one per day, findable again through the tag
 * tree like any other nested tag.
 * @param day - a `YYYY-MM-DD` day key, as `dayOf` produces.
 * @returns the diary tag without its leading `#`.
 */
export function diaryTagOf(day: string): string {
  return `日记/${day.split('-').join('/')}`
}

/**
 * The day a tag denotes, when it is one of the per-day diary tags.
 *
 * Only the exact `日记/YYYY/MM/DD` shape counts, and the date must exist in the
 * calendar: `日记/2026/02/30` is a person's typo in a tag, not a diary to count.
 * @param tag - a tag without `#`.
 * @returns the `YYYY-MM-DD` day key, or null for any other tag.
 */
export function diaryDayOf(tag: string): string | null {
  const match = /^日记\/(\d{4})\/(\d{2})\/(\d{2})$/.exec(tag)
  if (match === null) return null
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const date = new Date(Date.UTC(year, month - 1, day))
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null
  }
  return `${match[1]}-${match[2]}-${match[3]}`
}

/**
 * How many days have a diary, for the sidebar's count beside 日记.
 *
 * Counts distinct days rather than memos, so a legacy day that happens to have
 * two memos under its tag still reads as one diary. Walks the cached tags on
 * each memo — no re-parsing, no network — so it costs little more than one pass
 * over the corpus the sidebar already receives.
 * @param memos - every memo in the notebook.
 * @returns the number of distinct diary days present.
 */
export function countDiaryDays(memos: readonly { tags: readonly string[] }[]): number {
  const days = new Set<string>()
  for (const memo of memos) {
    for (const tag of memo.tags) {
      const day = diaryDayOf(tag)
      if (day !== null) days.add(day)
    }
  }
  return days.size
}

/** Which panel the main column is showing. */
export type FlomoView =
  /** The standalone TODO checklist. */
  | { kind: 'todo' }
  /** The full reverse-chronological feed. */
  | { kind: 'all' }
  | { kind: 'drafts' }
  /** The feed filtered to one tag. */
  | { kind: 'tag'; tag: string }
  /** The feed filtered to one calendar day. */
  | { kind: 'day'; day: string }
  /** The memos a `[[link]]` resolves to. */
  | { kind: 'link'; target: string }
  /** One memo in full, with its outgoing links and its backlinks. */
  | { kind: 'focus'; id: string }
  /** A handful of older notes, stable for the whole day. */
  | { kind: 'review' }
  | { kind: 'journal' }
  | { kind: 'learning' }
  /** AI 洞察: send a scope of notes to the configured AI provider. */
  | { kind: 'insight' }
  /** The full-page heatmap for a whole year. */
  | { kind: 'heatmap' }
  /** One note at a time, drawn at random. */
  | { kind: 'random' }
  | { kind: 'updates' }
  /** Repository and vault settings. */
  | { kind: 'settings' }

/**
 * Whether two views are the same destination.
 * @param a - first view.
 * @param b - second view.
 * @returns true when they address the same panel.
 */
export function sameView(a: FlomoView, b: FlomoView): boolean {
  if (a.kind !== b.kind) return false
  if (a.kind === 'tag' && b.kind === 'tag') return a.tag === b.tag
  if (a.kind === 'day' && b.kind === 'day') return a.day === b.day
  if (a.kind === 'link' && b.kind === 'link') return a.target === b.target
  if (a.kind === 'focus' && b.kind === 'focus') return a.id === b.id
  return true
}

/**
 * A short human label for a view, used as the main column's title.
 * @param view - the view.
 * @returns the label.
 */
export function viewTitle(view: FlomoView): string {
  switch (view.kind) {
    case 'todo':
      return 'TODO'
    case 'all':
      return '全部笔记'
    case 'drafts':
      return '草稿'
    case 'tag':
      return `#${view.tag}`
    case 'day':
      return absoluteDayLabel(view.day)
    case 'link':
      return `[[${view.target}]]`
    case 'focus':
      return '单条笔记'
    case 'review':
      return '每日回顾'
    case 'journal':
      return '日记回顾'
    case 'learning':
      return '每日认知'
    case 'insight':
      return 'AI 洞察'
    case 'heatmap':
      return '记录统计'
    case 'random':
      return '随机漫步'
    case 'updates':
      return '版本更新'
    case 'settings':
      return '设置'
  }
}

/**
 * Whether a view shows the capture box.
 *
 * Writing is a feed activity: it makes no sense to offer the composer over a
 * single memo's detail page or over the settings form.
 * @param view - the view.
 * @returns true when the composer belongs on this panel.
 */
export function showsComposer(view: FlomoView): boolean {
  return (
    view.kind === 'all' ||
    view.kind === 'tag' ||
    view.kind === 'day' ||
    view.kind === 'link'
  )
}

/**
 * Encode one view as the value of the `view` hash parameter — the address bar
 * form of the navigation model, so `#view=todo` is a bookmarkable address.
 *
 * Payloads (tag paths, memo ids) ride after a colon and are percent-encoded,
 * matching the `#memo=` deep link that already shares this hash.
 * @param view - the view to encode.
 * @returns the parameter value, or null when the view kind has no address.
 */
export function encodeViewParam(view: FlomoView): string | null {
  switch (view.kind) {
    case 'learning':
    case 'journal':
    case 'todo':
    case 'all':
    case 'drafts':
    case 'review':
    case 'insight':
    case 'heatmap':
    case 'random':
    case 'updates':
    case 'settings':
      return view.kind
    case 'tag':
      return `tag:${encodeURIComponent(view.tag)}`
    case 'day':
      return `day:${view.day}`
    case 'link':
      return `link:${encodeURIComponent(view.target)}`
    case 'focus':
      return `focus:${encodeURIComponent(view.id)}`
  }
}

/**
 * Decode a `view` hash parameter back into a view — the inverse of
 * {@linkcode encodeViewParam}.
 *
 * `URLSearchParams` undoes only its own transport encoding, and the hash can
 * come from two places: this app (payload percent-encoded by
 * {@linkcode encodeViewParam}) or a hand-typed address (payload raw). A
 * decode that tolerates both reads '开发环境' and '%E5%BC%80...' alike, and
 * a malformed escape refuses the value instead of throwing.
 * @param value - the raw parameter value, or null when the hash lacked one.
 * @returns the view, or null when the value addresses nothing recognizable.
 */
export function decodeViewParam(value: string | null): FlomoView | null {
  if (value === null) return null
  const colon = value.indexOf(':')
  const kind = colon === -1 ? value : value.slice(0, colon)
  const payload = colon === -1 ? '' : value.slice(colon + 1)
  let decoded = payload
  if (payload !== '') {
    try {
      decoded = decodeURIComponent(payload)
    } catch {
      return null // a malformed escape addresses nothing recognizable
    }
  }
  switch (kind) {
    case 'learning':
    case 'journal':
    case 'todo':
    case 'all':
    case 'drafts':
    case 'review':
    case 'insight':
    case 'heatmap':
    case 'random':
    case 'updates':
    case 'settings':
      return { kind } as FlomoView
    case 'tag':
      return decoded === '' ? null : { kind: 'tag', tag: decoded }
    case 'day':
      return /^\d{4}-\d{2}-\d{2}$/.test(payload) ? { kind: 'day', day: payload } : null
    case 'link':
      return decoded === '' ? null : { kind: 'link', target: decoded }
    case 'focus':
      return decoded === '' ? null : { kind: 'focus', id: decoded }
    default:
      return null
  }
}
