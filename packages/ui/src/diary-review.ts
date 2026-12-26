import { addressOf, branchMarkdown, dayOf, isInsideFence, nodeRef, outlineIndex, outlineItem, parseTags, readOutline, writeOutline } from '@flomo/core'
import type { Memo, NodeAddress } from '@flomo/core'
import { diaryDayOf, diaryTagOf } from './views.ts'
import type { EditorDrafts } from './editor-drafts.ts'

export function shiftDay(day: string, step: number) {
  const date = new Date(day + 'T12:00:00')
  date.setDate(date.getDate() + step)
  return dayOf(date)
}

export interface DayEntry { day: string; text: string }
export interface Bookmark extends NodeAddress { title: string }
export interface DiaryHit extends Bookmark {
  body: string
  task: boolean | null
  project: string
  parents: string[]
  source?: string
}

export function diarySources(memos: readonly Memo[], drafts?: EditorDrafts) {
  const first = new Map<string, Memo>()
  for (const memo of memos) {
    for (const tag of memo.tags) {
      const day = diaryDayOf(tag)
      if (!day) continue
      const other = first.get(day)
      if (!other || memo.createdAt < other.createdAt) first.set(day, memo)
    }
  }
  const entries = new Map<string, string>()
  for (const [day, memo] of first) entries.set(day, memo.content)
  // A user can switch days before the autosave timer fires.
  for (const day of drafts?.diaryDays() ?? []) {
    const pending = drafts?.get('diary:' + day)
    if (pending && !pending.submitted && pending.base === (entries.get(day) ?? '')) entries.set(day, pending.value)
  }
  return entries
}

export function withoutDate(day: string, raw: string): DayEntry {
  const doc = readOutline(raw, '#' + diaryTagOf(day))
  return { day, text: writeOutline({ before: [], after: [], rows: doc.rows }).trimEnd() }
}

export function diaryDays(memos: readonly Memo[], current: DayEntry, drafts?: EditorDrafts) {
  const entries = diarySources(memos, drafts)
  entries.set(current.day, current.text)
  return [...entries].sort(([a], [b]) => b.localeCompare(a)).map(([day, raw]) => withoutDate(day, raw)).filter((e) => e.text)
}

export function indexDay({ day, text }: DayEntry) {
  const { rows } = readOutline(text, '#' + diaryTagOf(day))
  const index = outlineIndex(rows)
  return { day, rows, index }
}

export function reviewRows(entry: DayEntry | ReturnType<typeof indexDay>, mode: 'topic' | 'task', query: string): DiaryHit[] {
  const { day, rows, index } = 'rows' in entry ? entry : indexDay(entry)
  const q = query.trim().toLowerCase()
  const results: DiaryHit[] = []
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]!
    const info = index[i]!
    if (row.kind === 'block' || !row.text.trim() || (mode === 'task' && row.task === null)) continue
    if (mode === 'topic' && !q && info.parent >= 0) continue
    const path: string[] = []
    for (let p = info.parent; mode === 'task' && p >= 0; p = index[p]!.parent) path.unshift(rows[p]!.text)
    const project = path.join(' › ')
    if (!(row.text + ' ' + project).toLowerCase().includes(q)) continue
    results.push({ ...addressOf(day, rows, i), title: row.text, project, parents: path, task: row.task,
      source: row.tail.startsWith(' @[') ? row.tail.trim() : undefined,
      body: mode === 'topic' ? branchMarkdown(rows.slice(i, info.end)) : row.text })
    if (mode === 'topic') i = info.end - 1
  }
  return results
}

export function pendingTasks(yesterday: DayEntry, today: DayEntry) {
  const key = (hit: DiaryHit) => JSON.stringify([...hit.parents, hit.title].map((t) => t.trim()))
  const existing = reviewRows(today, 'task', '')
  const done = new Set(existing.map(key))
  const sources = new Set(existing.map((t) => t.source))
  return reviewRows(yesterday, 'task', '').filter((hit) => {
    if (hit.task !== false || sources.has(nodeRef(hit)) || done.has(key(hit))) return false
    if (parseTags(hit.title).some((tag) => diaryDayOf(tag))) return false
    done.add(key(hit))
    return true
  })
}

/** Merge under matching headings or bullets. Add missing parents as context, never as extra tasks. */
export function carryTasks(today: DayEntry, tasks: readonly DiaryHit[]) {
  if (!tasks.length || isInsideFence(today.text, today.text.length)) return null
  const doc = readOutline(today.text, '#' + diaryTagOf(today.day))
  const rows = doc.rows
  let seq = rows.length
  for (const task of tasks) {
    let parent = -1
    const path = task.parents.filter((text) => text.trim() && !parseTags(text).some((tag) => diaryDayOf(tag)))
    for (const [depth, name] of [...path, task.title].entries()) {
      const index = outlineIndex(rows)
      const leaf = depth === path.length
      if (!leaf) {
        const match = rows.findIndex((r, i) => index[i]!.parent === parent && r.kind !== 'block' && r.text.trim() === name.trim())
        if (match >= 0) {
          parent = match
          continue
        }
      }
      const owner = rows[parent]
      if (owner?.kind === 'text') rows[parent] = { ...owner, kind: 'list', lead: '- ' }
      const indent = owner && owner.kind !== 'heading' ? owner.indent + '  ' : ''
      let at = index[parent]?.end ?? rows.length
      // Markdown bullets following a subheading would silently attach to it.
      if (!owner || owner.kind === 'heading') {
        for (let i = parent + 1; i < at; i = index[i]!.end) {
          if (rows[i]!.kind === 'heading') { at = i; break }
        }
      }
      const item = outlineItem(++seq, name.trim(), indent)
      if (leaf) {
        item.lead = '- [ ] '
        item.task = false
        item.tail = ' ' + nodeRef(task)
      }
      rows.splice(at, 0, item)
      parent = at
    }
  }
  return writeOutline(doc)
}

/** Keep the export limited to the visible filter, including all of its pages. */
export function reviewMarkdown(hits: readonly Bookmark[]) {
  let day = ''
  const lines: string[] = []
  for (const hit of hits) {
    if (day !== hit.day) {
      day = hit.day
      lines.push('## ' + day)
    }
    if (!('body' in hit)) lines.push('- ' + hit.title)
    else {
      const entry = hit as DiaryHit
      if (entry.task !== null && entry.body === entry.title) {
        const project = entry.project ? entry.project + ' › ' : ''
        lines.push((entry.task ? '- [x] ' : '- [ ] ') + project + entry.title)
      } else lines.push(entry.body.trimEnd())
    }
  }
  return lines.join('\n\n')
}

export function appendToDay(current: DayEntry, extra: string) {
  if (!extra.trim() || isInsideFence(current.text, current.text.length)) return null
  const doc = readOutline(current.text, '#' + diaryTagOf(current.day))
  const before = writeOutline({ ...doc, after: [] })
  return [before, extra.trimEnd(), ...doc.after].filter((part, i) => i !== 0 || part).join('\n')
}

export type Report = '周报' | '月报' | '年度总结'
export function reportPeriod(day: string, kind: Report): [string, string] {
  if (kind === '周报') return [shiftDay(day, -6), day]
  const prefix = day.slice(0, kind === '月报' ? 7 : 4)
  const from = prefix + (kind === '月报' ? '-01' : '-01-01')
  const end = new Date(from + 'T12:00:00')
  end.setMonth(end.getMonth() + (kind === '月报' ? 1 : 12), 0)
  return [from, dayOf(end)]
}

export function reportText(entries: readonly DayEntry[], from: string, to: string) {
  return entries.filter((e) => e.day >= from && e.day <= to).reverse()
    .map((e) => e.day + '\n' + e.text).join('\n\n')
}
