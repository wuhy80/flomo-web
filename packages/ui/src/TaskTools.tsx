import { useEffect, useState } from 'react'
import { dayOf, flattenTodos, parseDateOnly } from '@flomo/core'
import type { Todo, TodoPatch, TodoRepeat } from '@flomo/core'
import { shiftDay } from './diary-review.ts'
import { weekStart, weeklySummary } from './todo-planner.ts'

export function TaskFields({ value, change, today }: {
  value: TodoPatch; change: (patch: TodoPatch) => void; today: string
}) {
  const rule = value.repeat
  const [tags, setTags] = useState(value.tags?.join(' ') ?? '')
  const [project, setProject] = useState(value.project ?? '')
  useEffect(() => { setProject(value.project ?? '') }, [value.project])
  useEffect(() => { setTags(value.tags?.join(' ') ?? '') }, [value.tags])
  const [permission, setPermission] = useState(() => typeof Notification === 'undefined' ? 'unsupported' : Notification.permission)
  const date = value.plan || value.due
  const allow = async () => {
    if (typeof Notification === 'undefined') return
    try { setPermission(await Notification.requestPermission()) } catch { setPermission('denied') }
  }
  return <div className="fl-task-fields fl-todo-compose-fields">
    <label className="fl-todo-compose-field">计划日期
      <input type="date" value={value.plan ?? ''} onChange={e => change({ plan: e.target.value || null })} />
    </label>
    <label className="fl-todo-compose-field">截止日期
      <input type="date" value={value.due ?? ''} onChange={e => change({ due: e.target.value || null })} />
    </label>
    <label>时间<input type="time" value={value.time ?? ''} onChange={e =>
      change({ time: e.target.value || null, ...(!date && e.target.value ? { plan: today } : {}) })} /></label>
    <label>重复<select aria-label="重复" value={rule?.unit ?? ''} onChange={e => {
      const unit = e.target.value as TodoRepeat['unit']
      const d = parseDateOnly(date ?? today)
      if (unit === 'monthEnd') d.setMonth(d.getMonth() + 1, 0)
      if (unit === 'weekday') while ([0, 6].includes(d.getDay())) d.setDate(d.getDate() + 1)
      change({ repeat: unit ? { unit, every: 1 } : null,
        ...(unit && (!date || unit === 'monthEnd' || unit === 'weekday') ? { plan: dayOf(d) } : {}) })
    }}>
      <option value="">不重复</option><option value="day">每天</option><option value="weekday">工作日</option>
      <option value="week">每周</option><option value="month">每月</option><option value="monthEnd">每月末</option>
    </select></label>
    {rule && <label>间隔（{({ day: '天', weekday: '工作日', week: '周', month: '月', monthEnd: '月' })[rule.unit]}）
      <input type="number" min={1} max={999} value={rule.every} onChange={e =>
        change({ repeat: { ...rule, every: Math.min(999, Math.max(1, Math.trunc(+e.target.value))) } })} />
    </label>}
    <label>项目<input placeholder="项目名称" list="task-projects" value={project}
      onChange={e => setProject(e.target.value)} onBlur={() => {
        if (project.trim() !== (value.project ?? '')) change({ project: project.trim() || null })
      }} /></label>
    <label>标签<input placeholder="空格或逗号分隔" value={tags} onChange={e => setTags(e.target.value)}
      onBlur={() => {
        const list = [...new Set(tags.split(/[\s，,#]+/).filter(Boolean))]
        if (list.join(' ') !== (value.tags ?? []).join(' ')) change({ tags: list })
        setTags(list.join(' '))
      }} /></label>
    <div className="fl-task-remind">
      <label><input type="checkbox" disabled={!date || !value.time} checked={!!(date && value.time && value.remind)}
        onChange={e => change({ remind: e.target.checked || null })} />到时提醒</label>
      {!date || !value.time ? '请先设置日期和时间' : '按计划日提醒，无计划日时使用截止日'}
      {value.remind && <><span>需网页打开且已解锁，系统通知隐藏任务内容。</span>
        {permission === 'default' && <button type="button" onClick={() => void allow()}>允许浏览器通知</button>}
        {permission === 'denied' && <span>通知权限已关闭，请在浏览器设置中允许。</span>}
        {permission === 'unsupported' && <span>当前浏览器不支持系统通知。</span>}
        {permission === 'granted' && <span>已允许通知</span>}</>}
    </div>
  </div>
}

/** Never persist diary text or task titles in the notification history. */
export function useTodoReminders(todos: readonly Todo[], enabled: boolean) {
  useEffect(() => {
    if (!enabled || typeof Notification === 'undefined') return
    const tasks = flattenTodos(todos).map(e => e.todo).filter(t => !t.completedAt && t.remind && t.time && (t.plan || t.due))
    if (!tasks.length) return
    const check = () => {
      if (Notification.permission !== 'granted') return
      const now = new Date()
      for (const task of tasks) {
        const due = new Date((task.plan ?? task.due) + 'T' + task.time)
        if (!(+due <= +now && +now - +due < 3600000)) continue
        const key = 'flomo:reminder:' + task.id
        const stamp = String(+due)
        if (delivered.get(key) === stamp) continue
        try { if (localStorage.getItem(key) === stamp) continue } catch { /* Memory fallback. */ }
        const record = () => {
          delivered.set(key, stamp)
          try { localStorage.setItem(key, stamp) } catch { /* Storage disabled. */ }
        }
        const title = 'flomo · 待办提醒'
        const options = { body: '有任务到了计划时间，打开 TODO 查看。', tag: key }
        try {
          const alert = new Notification(title, options)
          alert.onclick = () => { window.focus(); location.hash = 'view=todo'; alert.close() }
          record()
        } catch {
          // Android Chrome requires the service-worker API even for local alerts.
          if ('serviceWorker' in navigator && !pending.has(key)) {
            pending.add(key)
            void navigator.serviceWorker.getRegistration().then(async registration => {
              if (!registration || stopped) return
              await registration.showNotification(title, options)
              record()
            }).catch(() => {}).finally(() => pending.delete(key))
          }
        }
      }
    }
    let stopped = false
    const pending = new Set<string>()
    check()
    const id = window.setInterval(check, 15000)
    window.addEventListener('focus', check)
    return () => { stopped = true; window.clearInterval(id); window.removeEventListener('focus', check) }
  }, [enabled, todos])
}
const delivered = new Map<string, string>()

export function TaskCalendar({ today, tasks, move, render, selected, setSelected }: {
  selected: string; setSelected: (day: string) => void
  today: string; tasks: Todo[]; move: (id: string, day: string) => void; render: (items: Todo[]) => React.ReactNode
}) {
  const [month, setMonth] = useState(false)
  const [hover, setHover] = useState('')
  const monthKey = selected.slice(0, 7)
  const first = weekStart(month ? monthKey + '-01' : selected)
  const days = Array.from({ length: month ? 42 : 7 }, (_, i) => shiftDay(first, i))
  const step = (offset: number) => {
    const d = parseDateOnly(selected)
    if (month) d.setMonth(d.getMonth() + offset, 1)
    else d.setDate(d.getDate() + offset * 7)
    setSelected(dayOf(d))
  }
  const forDay = (day: string) => tasks.filter(t => t.plan === day || t.due === day)
  const chosen = forDay(selected)
  return <>
    <div className="fl-task-tools">
      <button type="button" aria-label="上一段" onClick={() => step(-1)}>‹</button>
      <strong>{month ? monthKey : first + ' 至 ' + days[6]!.slice(5)}</strong>
      <button type="button" aria-label="下一段" onClick={() => step(1)}>›</button>
      <button type="button" onClick={() => setSelected(today)}>今天</button>
      <button type="button" aria-pressed={!month} onClick={() => setMonth(false)}>周</button>
      <button type="button" aria-pressed={month} onClick={() => setMonth(true)}>月</button>
    </div>
    <div className="fl-task-calendar" data-month={month}>
      {Array.from('一二三四五六日', d => <strong key={d}>{d}</strong>)}
      {days.map(day => {
        const items = forDay(day)
        return <div key={day} data-day={day} data-hover={day === hover} data-current={day === today}
          data-faded={month && !day.startsWith(monthKey)} data-selected={day === selected}
          onDragOver={e => { if (e.dataTransfer.types.includes('application/x-flomo-task')) { e.preventDefault(); setHover(day) } }}
          onDragLeave={() => setHover('')} onDrop={e => {
            e.preventDefault()
            const id = e.dataTransfer.getData('application/x-flomo-task')
            if (tasks.some(t => t.id === id)) { move(id, day); setSelected(day) }
            setHover('')
          }}>
          <button type="button" aria-label={day + '，' + items.length + ' 项'} onClick={() => setSelected(day)}>
            {Number(day.slice(-2))}{!!items.length && <small>{items.length}</small>}
          </button>
          {items.slice(0, month ? 2 : 5).map(t => <button type="button" draggable key={t.id}
            data-deadline={t.due === day} title={t.content} onClick={() => setSelected(day)}
            onDragStart={e => e.dataTransfer.setData('application/x-flomo-task', t.id)}>
            {t.due === day ? '截止 ' : ''}{t.content}
          </button>)}
        </div>
      })}
    </div>
    <p className="fl-todo-compose-hint">拖到日期可改计划日，橙色标记截止日。两者不同时会分别显示。</p>
    <h3>{selected} · {chosen.length} 项</h3>
    {chosen.length ? render(chosen) : <div className="fl-todo-empty">这天没有安排</div>}
  </>
}

export function TaskStats({ tasks, today }: { tasks: Todo[]; today: string }) {
  const [day, setDay] = useState(today)
  const [copied, setCopied] = useState(false)
  const counts = new Map<string, number>()
  for (const task of tasks) {
    if (!task.completedAt) continue
    const key = dayOf(new Date(task.completedAt))
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  const sum = (start: string, end: string) => [...counts].reduce((n, [d, v]) => n + (d >= start && d <= end ? v : 0), 0)
  const week = weekStart(day)
  const month = day.slice(0, 7)
  const report = weeklySummary(tasks, day)
  const chart = (label: string, dates: string[], values: number[]) => {
    const max = Math.max(1, ...values)
    return <section className="fl-task-chart"><h3>{label}</h3><div>{dates.map((date, i) =>
      <button key={date} type="button" title={date + ' · ' + values[i] + ' 项'} onClick={() => setDay(date)}>
        {values[i]}<i style={{ height: Math.max(2, 60 * values[i]! / max) }} />{label.includes('个月') ? Number(date.slice(5, 7)) + '月' : date.slice(5)}
      </button>)}</div></section>
  }
  const daily = Array.from({ length: 7 }, (_, i) => shiftDay(week, i))
  const weeks = Array.from({ length: 6 }, (_, i) => shiftDay(week, (i - 5) * 7))
  const months = weeks.map((_, i) => {
    const d = parseDateOnly(month + '-01')
    d.setMonth(d.getMonth() + i - 5)
    return dayOf(d)
  })
  return <div className="fl-task-stats">
    <div className="fl-task-tools">
      <input aria-label="统计日期" type="date" value={day} onChange={e => { if (e.target.value) setDay(e.target.value) }} />
      <strong>当天 {counts.get(day) ?? 0} · 本周 {sum(week, shiftDay(week, 6))} · 当月 {sum(month, month + '-31')}</strong>
    </div>
    {chart('本周每日完成', daily, daily.map(d => counts.get(d) ?? 0))}
    {chart('近六周完成', weeks, weeks.map(d => sum(d, shiftDay(d, 6))))}
    {chart('近六个月完成', months, months.map(d => sum(d, d.slice(0, 7) + '-31')))}
    <div className="fl-task-tools"><strong>本周周报</strong>
      <button type="button" onClick={async () => {
        try { await navigator.clipboard.writeText(report); setCopied(true); window.setTimeout(() => setCopied(false), 2000) }
        catch { document.querySelector<HTMLTextAreaElement>('.fl-task-stats textarea')?.select() }
      }}>{copied ? '已复制' : '复制周报'}</button>
    </div>
    <textarea aria-label="任务周报" readOnly value={report} rows={9} />
  </div>
}
