import { headingLabel, type Memo } from '@flomo/core'

/** Only ids and modes are kept in the encrypted preference. Resolve titles from live notes. */
export interface NoteTabs {
  tabs: string[]
  editing: string[]
  recent: string[]
  side?: string
}

export const recentLimit = 24
const strings = (items: unknown, ids: ReadonlySet<string>) => [...new Set(
  Array.isArray(items) ? items.filter((id): id is string => typeof id === 'string' && ids.has(id)) : [],
)]

export function readTabs(value: Partial<NoteTabs> | null, ids: ReadonlySet<string>): NoteTabs {
  const tabs = strings(value?.tabs, ids)
  return {
    tabs, editing: strings(value?.editing, new Set(tabs)),
    recent: strings(value?.recent, ids).slice(0, recentLimit),
    side: typeof value?.side === 'string' && tabs.includes(value.side) ? value.side : undefined,
  }
}

export function visitTab(state: NoteTabs, id: string, previous?: string): NoteTabs {
  const side = state.side === id ? (previous !== id && previous && state.tabs.includes(previous) ? previous : undefined) : state.side
  if (side === state.side && state.recent[0] === id && state.tabs.includes(id)) return state
  return {
    ...state, side,
    tabs: state.tabs.includes(id) ? state.tabs : [...state.tabs, id],
    recent: [id, ...state.recent.filter(entry => entry !== id)].slice(0, recentLimit),
  }
}

export function closeTab(state: NoteTabs, id: string): NoteTabs {
  return {
    ...state, tabs: state.tabs.filter(item => item !== id), editing: state.editing.filter(item => item !== id),
    side: state.side === id ? undefined : state.side,
  }
}

const titles = new WeakMap<Memo, string>()

export function noteTitle(memo: Memo) {
  const saved = titles.get(memo)
  if (saved) return saved
  const first = memo.content.slice(0, 192).trimStart().split('\n', 1)[0] ?? ''
  const title = headingLabel(first.replace(/^(?:#{1,6}|[-*+]|\d+\.)\s+(?:\[[xX ]\]\s+)?/, '')) || '无标题笔记'
  titles.set(memo, title)
  return title
}

type Candidate = { memo: Memo; title: string; score: number; recent: number }

/** Search only while the picker is visible. The list at rest never scans every body. */
export function quickMatches(memos: readonly Memo[], recent: readonly string[], query: string, excluded?: string) {
  const find = query.trim().toLowerCase()
  const terms = find.split(/\s+/).filter(Boolean)
  const foldCase = find.toUpperCase() !== find
  const ranks = new Map(recent.map((id, index) => [id, index]))
  const results: Candidate[] = []
  for (const memo of memos) {
    if (memo.id === excluded) continue
    const rank = ranks.get(memo.id)
    if (!find && rank === undefined && results.length >= recentLimit) continue
    const title = noteTitle(memo)
    const label = title.toLowerCase()
    const titleHit = terms.every(term => label.includes(term))
    if (!titleHit) {
      const body = foldCase ? memo.content.toLowerCase() : memo.content
      if (!terms.every(term => body.includes(term))) continue
    }
    const score = !find || label === find ? 0 : label.startsWith(find) ? 1 : titleHit ? 2 : 3
    results.push({ memo, title, score, recent: rank ?? recentLimit })
  }
  return results.sort((a, b) => a.score - b.score || a.recent - b.recent).slice(0, find ? 40 : recentLimit)
}
