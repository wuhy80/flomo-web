import { dayOf, NEAR_DAYS, parseDateOnly, todoDueState } from '@flomo/core'
import type { Todo, TodoPatch, TodoPriority, TodoQuadrant, TodoRepeat } from '@flomo/core'
import type { TodoQuickFields } from './session.ts'
import { shiftDay } from './diary-review.ts'

export const taskViews = {
  today: '今天', week: '未来 7 天', inbox: '收集箱', list: '全部任务', quadrant: '四象限',
  calendar: '日历', done: '已完成', stats: '统计', trash: '回收站',
}
export type TaskView = keyof typeof taskViews

export function weekStart(day: string) {
  return shiftDay(day, -((parseDateOnly(day).getDay() + 6) % 7))
}

export function repeatLabel(rule: TodoRepeat) {
  const unit = { day: '天', weekday: '工作日', week: '周', month: '月', monthEnd: '月末' }[rule.unit]
  return '每' + (rule.every > 1 ? rule.every : '') + unit
}

function monthEnd(today: string) {
  const d = parseDateOnly(today)
  d.setMonth(d.getMonth() + 1, 0)
  return dayOf(d)
}

/** Parse a copy of the line. The original stays in the input until confirmed. */
export function parseTask(input: string, today: string): TodoQuickFields {
  let text = input.trim()
  const fields: TodoQuickFields = { content: text }
  const consume = (match: RegExpExecArray) => {
    text = (text.slice(0, match.index) + ' ' + text.slice(match.index + match[0].length)).trim()
  }
  const rank = /(?:^|\s)(p[123])(?=\s|$)/i.exec(text)
  if (rank) { fields.priority = rank[1]!.toUpperCase() as TodoPriority; consume(rank) }

  const weekdays = '一二三四五六日'
  const repeat = /每(?:隔)?([1-9]\d{0,2})?(个月|月最后一天|月末|工作日|天|日|周[一二三四五六日天]?|月)/.exec(text)
  if (repeat) {
    const name = repeat[2]!
    const unit = name.includes('末') || name.endsWith('一天') ? 'monthEnd' : name.includes('月') ? 'month'
      : name.startsWith('周') ? 'week' : name === '工作日' ? 'weekday' : 'day'
    fields.repeat = { unit, every: Number(repeat[1] ?? 1) }
    let plan = today
    if (unit === 'monthEnd') plan = monthEnd(today)
    if (unit === 'weekday') while ([0, 6].includes(parseDateOnly(plan).getDay())) plan = shiftDay(plan, 1)
    if (unit === 'week' && name.length > 1) {
      plan = shiftDay(weekStart(today), weekdays.indexOf(name[1]!.replace('天', '日')))
      if (plan < today) plan = shiftDay(plan, 7)
    }
    fields.plan = plan
    consume(repeat)
  }
  // A date without 截止 is a plan. Explicit deadlines never move on a star click.
  const datePattern = /(截止(?:到)?\s*)?(今天|明天|后天|大后天|(?:下|本)?周[一二三四五六日天]|\d{4}-\d{2}-\d{2}|\d{1,2}月\d{1,2}日)/
  for (let i = 0; i < 2; i++) {
    const date = datePattern.exec(text)
    if (!date) break
    const name = date[2]!
    let day = name
    const offset = ['今天', '明天', '后天', '大后天'].indexOf(name)
    if (offset >= 0) day = shiftDay(today, offset)
    else if (name.includes('周')) {
      day = shiftDay(weekStart(today), weekdays.indexOf(name.at(-1)!.replace('天', '日')))
      if (name.startsWith('下') || (name.startsWith('周') && day < today)) day = shiftDay(day, 7)
    } else if (name.includes('月')) {
      const [month, d] = name.split(/[月日]/)
      day = today.slice(0, 5) + month!.padStart(2, '0') + '-' + d!.padStart(2, '0')
      if (day < today) day = (Number(today.slice(0, 4)) + 1) + day.slice(4)
    }
    if (dayOf(parseDateOnly(day)) !== day) break
    const key = date[1] ? 'due' : 'plan'
    if (fields[key] && (key === 'due' || !repeat)) break
    fields[key] = day
    consume(date)
  }
  const time = /(?<!\d)(凌晨|早上|上午|中午|下午|晚上)?\s*([01]?\d|2[0-3])(?:[:：]([0-5]\d)(?!\d)|点(半|[0-5]?\d分?)?)/.exec(text)
  if (time) {
    let hour = Number(time[2])
    if (['下午', '晚上', '中午'].includes(time[1] ?? '') && hour < 12) hour += 12
    if ((time[1] === '凌晨' || time[1] === '上午') && hour === 12) hour = 0
    const minute = time[3] ?? (time[4] === '半' ? '30' : time[4]?.replace('分', '') ?? '00')
    fields.time = String(hour).padStart(2, '0') + ':' + minute.padStart(2, '0')
    if (!fields.plan && !fields.due) fields.plan = today
    consume(time)
  }
  if (!text) return { content: input.trim() }
  return { ...fields, content: text.replace(/[ \t]{2,}/g, ' ') }
}

export function todayGroup(todo: Pick<TodoPatch, 'due' | 'plan'>, day: string) {
  if (todo.due && todo.due < day) return '逾期'
  if (todo.due === day) return '今天到期'
  if (todo.plan && todo.plan < day) return '此前计划'
  if (todo.plan === day) return '今天计划'
  return ''
}

export function futureDay(todo: Todo, today: string, end: string) {
  return [todo.plan, todo.due].filter((d): d is string => !!d && d > today && d <= end).sort()[0]
}

export function bySchedule(a: Todo, b: Todo) {
  const key = (t: Todo) => [t.plan, t.due].filter(Boolean).sort()[0] ?? 'z'
  return key(a).localeCompare(key(b)) || (a.time ?? 'z').localeCompare(b.time ?? 'z')
    || (a.priority ?? 'z').localeCompare(b.priority ?? 'z')
}

/** Only crossing the urgency boundary changes dates. The caller must confirm a due change. */
export function quadrantPatch(todo: Todo, target: TodoQuadrant, day: string): TodoPatch {
  const important = target === 'do' || target === 'plan'
  const urgent = target === 'do' || target === 'delegate'
  const patch: TodoPatch = {}
  if (important !== (todo.priority === 'P1' || todo.priority === 'P2')) patch.priority = important ? 'P2' : 'P3'
  const near = (d?: string) => d && todoDueState(d, parseDateOnly(day)) !== 'later'
  if (urgent && !near(todo.plan) && !near(todo.due)) patch.plan = day
  if (!urgent) {
    const later = shiftDay(day, NEAR_DAYS + 1)
    if (near(todo.plan)) patch.plan = later
    if (near(todo.due)) patch.due = later
  }
  return patch
}

export const emptyFilter = { query: '', priority: '', project: '', tag: '', state: '', date: '' }
export function matchesTask(t: Todo, filter: typeof emptyFilter, day: string, path = '') {
  const haystack = [t.content, t.notes, t.project, path, ...(t.tags ?? [])].join(' ').toLowerCase()
  return filter.query.toLowerCase().trim().split(/\s+/).every(word => haystack.includes(word))
    && (!filter.priority || (t.priority ?? 'none') === filter.priority)
    && (!filter.project || filter.project === t.project)
    && (!filter.tag || t.tags?.includes(filter.tag))
    && (!filter.state || (t.completedAt ? 'done' : 'open') === filter.state)
    && (!filter.date || (filter.date === 'overdue' ? !t.completedAt && t.due && t.due < day
      : filter.date === 'none' ? !t.due && !t.plan : t.plan === day || t.due === day))
}

export function weeklySummary(tasks: Todo[], day: string) {
  const start = weekStart(day)
  const end = shiftDay(start, 6)
  const done = tasks.filter(t => t.completedAt && dayOf(new Date(t.completedAt)) >= start && dayOf(new Date(t.completedAt)) <= end)
  const pending = tasks.filter(t => !t.completedAt && [t.plan, t.due].some(d => d && d <= end))
  const lines = (items: Todo[]) => items.map(t => '- ' + (t.project ? '〔' + t.project + '〕' : '') + t.content)
  return ['## 任务周报 ' + start + ' 至 ' + end, '', '### 已完成（' + done.length + '）', ...lines(done),
    '', '### 待跟进（' + pending.length + '）', ...lines(pending)].join('\n')
}
