import type { Todo, TodoRepeat, TodoSource } from './types.ts'
import { addressOf } from './node-reference.ts'
import { originalImageRefs } from './archive.ts'
import { readOutline } from './outline.ts'
import { dayOf } from './time.ts'

export function validRepeat(rule: TodoRepeat | null | undefined): rule is TodoRepeat {
  return !!rule && ['day', 'weekday', 'week', 'month', 'monthEnd'].includes(rule.unit)
    && Number.isInteger(rule.every) && rule.every >= 1 && rule.every <= 999
    && (rule.anchor === undefined || (Number.isInteger(rule.anchor) && rule.anchor > 0 && rule.anchor <= 31))
}

/** Local calendar arithmetic. Never add 24 hours across a daylight saving change. */
export function nextTodoDate(day: string, rule: TodoRepeat) {
  const date = new Date(day + 'T12:00:00')
  const n = rule.every
  if (rule.unit === 'month' || rule.unit === 'monthEnd') {
    const preferred = rule.unit === 'monthEnd' ? 31 : rule.anchor ?? date.getDate()
    date.setMonth(date.getMonth() + n + 1, 0)
    date.setDate(Math.min(preferred, date.getDate()))
  } else if (rule.unit === 'weekday') {
    for (let left = n; left > 0;) {
      date.setDate(date.getDate() + 1)
      if (![0, 6].includes(date.getDay())) left--
    }
  } else date.setDate(date.getDate() + n * (rule.unit === 'week' ? 7 : 1))
  return dayOf(date)
}

/** The next occurrence follows the original rhythm, skipping missed dates. */
export function occurrenceDate(todo: Todo, today: string) {
  const start = todo.plan ?? todo.due ?? today
  const rule = { ...todo.repeat! }
  if (rule.unit === 'month') rule.anchor ??= Number(start.slice(-2))
  let next = nextTodoDate(start, rule)
  while (next <= today && next > start && next.length === 10) {
    const later = nextTodoDate(next, rule)
    if (later <= next) break
    next = later
  }
  const dates: Pick<Todo, 'plan' | 'due' | 'repeat'> = { repeat: rule }
  if (todo.plan || !todo.due) dates.plan = next
  if (todo.due) {
    const due = new Date(todo.due + 'T12:00:00')
    const offset = (Date.parse(next) - Date.parse(start)) / 86400000
    due.setDate(due.getDate() + offset)
    dates.due = dayOf(due)
  }
  return dates
}

/** Resolve only real checklist rows. Patch the physical marker in place so that
 * editor annotations, spacing, continuation lines and code fences stay intact. */
export function todoLinks(memoId: string, day: string, content: string) {
  const doc = readOutline(content, '#日记/' + day.replaceAll('-', '/'))
  const fenced = new Set<number>()
  let fence = ''
  content.split('\n').forEach((line, index) => {
    const marker = /^\s*(`{3,}|~{3,})/.exec(line)?.[1]
    if (fence) {
      fenced.add(index)
      if (marker?.startsWith(fence) && line.trim() === marker) fence = ''
    } else if (marker) fence = marker
  })
  let line = doc.before.length
  return doc.rows.flatMap((row, at) => {
    const index = line
    line += row.text.split('\n').length + row.blanks.length
    if (fenced.has(index) || row.task === null || !row.text.trim()) return []
    const source: TodoSource = { memoId, ...addressOf(day, doc.rows, at), text: row.text }
    return [{ source, line: index, done: row.task, prefix: row.indent + row.lead }]
  })
}

export function sourceRow(links: ReturnType<typeof todoLinks>, ref: TodoSource) {
  const matches = links.filter(({ source }) => source.memoId === ref.memoId && source.day === ref.day
    && source.token === ref.token && originalImageRefs(source.text) === originalImageRefs(ref.text))
  return matches.length === 1 ? matches[0] : undefined
}
