import { headingLabel, searchBody, type Memo } from '@flomo/core'

/** Only ids, positions and modes are kept in the encrypted preference. */
interface ClosedTab { id: string; index: number; editing: boolean }
export interface NoteTabs {
  tabs: string[]
  editing: string[]
  recent: string[]
  side?: string
  pinned?: string[]
  closed?: ClosedTab[]
  width?: number
}

export const recentLimit = 24
export const navigationLimit = 48
export interface NotePath { ids: string[]; at: number }

/** Only primary notes enter navigation history. Unlike the recent picker,
 * visits can repeat and stepping back keeps the forward branch intact. */
export function followNote(path: NotePath, active: string | null, open: ReadonlySet<string>): NotePath {
  let { ids, at } = path
  // A remotely deleted current note still has an empty detail page. Keep its
  // cursor until leaving that page so Back doesn't skip the preceding note.
  const keep = (id: string, index: number) => open.has(id) || (id === active && index === path.at)
  if (ids.some((id, index) => !keep(id, index))) {
    // Closing or deleting a tab can turn A → B → A into two adjacent visits.
    // Collapse them and keep the cursor on the same visit when possible.
    ids = []
    at = -1
    for (const [index, id] of path.ids.entries()) {
      if (!keep(id, index)) continue
      if (ids.at(-1) !== id) ids.push(id)
      if (index <= path.at) at = ids.length - 1
    }
    if (active && ids[at + 1] === active && !open.has(path.ids[path.at]!)) at++
    if (at < 0 && ids.length) at = 0
  }
  if (!active || !open.has(active) || ids[at] === active) return ids === path.ids ? path : { ids, at }
  const visits = [...ids.slice(0, at + 1), active].slice(-navigationLimit)
  return { ids: visits, at: visits.length - 1 }
}

export function stepNote(path: NotePath, direction: -1 | 1): NotePath {
  const at = path.at + direction
  return path.ids[at] === undefined ? path : { ids: path.ids, at }
}

export const defaultWidth = 58
export const splitWidth = (width = defaultWidth) =>
  Number.isFinite(width) ? Math.max(32, Math.min(68, Math.round(width))) : defaultWidth
const strings = (items: unknown, ids: ReadonlySet<string>) => [...new Set(
  Array.isArray(items) ? items.filter((id): id is string => typeof id === 'string' && ids.has(id)) : [],
)]

export function readTabs(value: Partial<NoteTabs> | null, ids: ReadonlySet<string>): NoteTabs {
  const open = new Set(strings(value?.tabs, ids))
  const pinned = strings(value?.pinned, open)
  const closed: ClosedTab[] = []
  if (Array.isArray(value?.closed)) for (const entry of value.closed) {
    if (!ids.has(entry?.id) || open.has(entry.id) || closed.some(item => item.id === entry.id)) continue
    closed.push({ id: entry.id, index: Number.isSafeInteger(entry.index) && entry.index >= 0 ? entry.index : open.size,
      editing: entry.editing === true })
    if (closed.length === recentLimit) break
  }
  return {
    tabs: [...pinned, ...[...open].filter(id => !pinned.includes(id))], pinned, closed,
    editing: strings(value?.editing, open), width: splitWidth(value?.width),
    recent: strings(value?.recent, ids).slice(0, recentLimit),
    side: typeof value?.side === 'string' && open.has(value.side) ? value.side : undefined,
  }
}

export function visitTab(state: NoteTabs, id: string, previous?: string): NoteTabs {
  const side = state.side === id ? (previous !== id && previous && state.tabs.includes(previous) ? previous : undefined) : state.side
  if (side === state.side && state.recent[0] === id && state.tabs.includes(id)) return state
  return {
    ...state, side,
    tabs: state.tabs.includes(id) ? state.tabs : [...state.tabs, id],
    closed: state.closed?.filter(tab => tab.id !== id),
    recent: [id, ...state.recent.filter(entry => entry !== id)].slice(0, recentLimit),
  }
}

/** A pin is local to the tab strip. It never changes the note's pinned flag. */
export function togglePin(state: NoteTabs, id: string): NoteTabs {
  if (!state.tabs.includes(id)) return state
  const pins = state.pinned ?? []
  const unpin = pins.includes(id)
  const pinned = unpin ? pins.filter(item => item !== id) : [...pins, id]
  return { ...state, pinned, tabs: [...pinned, ...(unpin ? [id] : []),
    ...state.tabs.filter(item => item !== id && !pins.includes(item))] }
}

export function moveTab(state: NoteTabs, id: string, index: number): NoteTabs {
  const from = state.tabs.indexOf(id)
  const count = state.pinned?.length ?? 0
  if (from < 0 || index < 0 || index >= state.tabs.length || index === from || (index < count) !== (from < count)) return state
  const tabs = [...state.tabs]
  tabs.splice(from, 1)
  tabs.splice(index, 0, id)
  return { ...state, tabs, pinned: tabs.slice(0, count) }
}

export type CloseMode = 'one' | 'others' | 'right'
export function closeTab(state: NoteTabs, id: string, mode: CloseMode = 'one'): NoteTabs {
  const at = state.tabs.indexOf(id)
  if (at < 0) return state
  const closed: ClosedTab[] = []
  const tabs = state.tabs.filter((item, index) => {
    const remove = mode === 'one' ? at === index : mode === 'others' ? at !== index : index > at
    if (!remove || state.pinned?.includes(item)) return true
    closed.push({ id: item, index, editing: state.editing.includes(item) })
    return false
  })
  if (!closed.length) return state
  const keep = new Set(tabs)
  return {
    ...state, tabs, editing: state.editing.filter(item => keep.has(item)),
    side: state.side && keep.has(state.side) ? state.side : undefined,
    closed: [...closed, ...state.closed ?? []].slice(0, recentLimit),
  }
}

export function reopenTab(state: NoteTabs): NoteTabs {
  const entry = state.closed?.[0]
  if (!entry) return state
  const tabs = [...state.tabs]
  tabs.splice(Math.max(state.pinned?.length ?? 0, entry.index), 0, entry.id)
  return { ...state, tabs, closed: state.closed?.slice(1), editing: entry.editing ? [...state.editing, entry.id] : state.editing }
}

const titles = new WeakMap<Memo, { title: string; label: string; content: string }>()
function titleOf(memo: Memo) {
  const saved = titles.get(memo)
  if (saved?.content === memo.content) return saved
  const first = memo.content.slice(0, 192).trimStart().split('\n', 1)[0] ?? ''
  const title = headingLabel(first.replace(/^(?:#{1,6}|[-*+]|\d+\.)\s+(?:\[[xX ]\]\s+)?/, '')) || '无标题笔记'
  const item = { title, label: title.toLocaleLowerCase(), content: memo.content }
  titles.set(memo, item)
  return item
}
export const noteTitle = (memo: Memo) => titleOf(memo).title

type Candidate = { memo: Memo; title: string; recent: number }

function inOrder(label: string, letters: string) {
  let next = 0
  for (const char of letters) {
    const index = label.indexOf(char, next)
    if (index < 0) return false
    next = index + char.length
  }
  return true
}

/** Keep at most one page + recent hits per tier, even when every body matches. */
export function quickMatches(memos: readonly Memo[], recent: readonly string[], query: string, excluded?: string) {
  const find = query.trim().toLocaleLowerCase()
  const terms = find.split(/\s+/)
  const letters = terms.join('')
  const limit = find ? 40 : recentLimit
  const ranks = new Map(recent.slice(0, recentLimit).map((id, index) => [id, index]))
  const groups: Candidate[][] = [[], [], [], [], []]
  for (const memo of memos) {
    if (memo.id === excluded) continue
    const rank = ranks.get(memo.id)
    if (!find && rank === undefined && groups[0]!.length >= limit) continue
    const { title, label } = titleOf(memo)
    let score = 0
    if (find && label !== find) {
      if (label.startsWith(find)) score = 1
      else if (terms.every(term => label.includes(term))) score = 2
      else {
        // Later non-recent body/fuzzy hits can't displace a full page of body hits.
        if (rank === undefined && groups[3]!.length >= limit) continue
        const body = searchBody(memo)
        if (terms.every(term => body.includes(term))) score = 3
        else if (letters.length > 1 && inOrder(label, letters)) score = 4
        else continue
      }
    }
    const group = groups[score]!
    if (group.length < limit || rank !== undefined) group.push({ memo, title, recent: rank ?? recentLimit })
  }
  return groups.flatMap(group => group.sort((a, b) => a.recent - b.recent)).slice(0, limit)
}
