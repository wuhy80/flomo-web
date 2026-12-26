import { addressOf, branchMarkdown, dayOf, isInsideFence, nodeRef, outlineIndex, parseTags, readOutline, writeOutline } from '@flomo/core'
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
export interface DiaryHit extends Bookmark { body: string; task: boolean | null; project: string }

export function diaryDays(memos: readonly Memo[], current: DayEntry, drafts?: EditorDrafts) {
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
  entries.set(current.day, current.text)
  return [...entries].sort(([a], [b]) => b.localeCompare(a)).map(([day, raw]) => {
    const doc = readOutline(raw, '#' + diaryTagOf(day))
    return { day, text: writeOutline({ before: [], after: [], rows: doc.rows }).trimEnd() }
  }).filter((entry) => entry.text)
}

export function reviewRows({ day, text }: DayEntry, mode: 'topic' | 'task', query: string): DiaryHit[] {
  const { rows } = readOutline(text, '#' + diaryTagOf(day))
  const index = outlineIndex(rows)
  const q = query.trim().toLowerCase()
  const results: DiaryHit[] = []
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]!
    const info = index[i]!
    if (row.kind === 'block' || !row.text.trim() || (mode === 'task' && row.task === null)) continue
    if (mode === 'topic' && !q && info.parent >= 0) continue
    const path = []
    for (let p = info.parent; mode === 'task' && p >= 0; p = index[p]!.parent) path.unshift(rows[p]!.text)
    const project = path.join(' › ')
    if (!(row.text + ' ' + project).toLowerCase().includes(q)) continue
    results.push({ ...addressOf(day, rows, i), title: row.text, project, task: row.task,
      body: mode === 'topic' ? branchMarkdown(rows.slice(i, info.end)) : row.text })
    if (mode === 'topic') i = info.end - 1
  }
  return results
}

export function pendingTasks(yesterday: DayEntry, today: DayEntry) {
  const done = new Set(reviewRows(today, 'task', '').map((hit) => hit.title.trim()))
  return reviewRows(yesterday, 'task', '').filter((hit) => {
    if (hit.task !== false || today.text.includes(nodeRef(hit))) return false
    const label = hit.title.trim()
    if (!label || done.has(label) || parseTags(label).some((tag) => diaryDayOf(tag))) return false
    done.add(label)
    return true
  })
}

export function carryText(tasks: readonly DiaryHit[]) {
  return tasks.map((task) => '- [ ] ' + task.title.trim().replaceAll('\n', '  \n  ') + ' ' + nodeRef(task)).join('\n')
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
