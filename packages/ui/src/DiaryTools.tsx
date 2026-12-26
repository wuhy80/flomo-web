import { useEffect, useMemo, useState } from 'react'
import { dayOf, flattenTodos, nodeRef, outlineText, todoLinks } from '@flomo/core'
import type { Todo } from '@flomo/core'
import type { Memo } from '@flomo/core'
import type { Destination } from './journal.ts'
import type { JournalTab } from './JournalView.tsx'
import { carryTasks, diarySources, indexDay, pendingTasks, reportPeriod, reportText, reviewMarkdown, reviewRows, shiftDay, withoutDate } from './diary-review.ts'
import { downloadText } from './download.ts'
import type { Bookmark, DiaryHit, Report } from './diary-review.ts'
import { OutlineAi } from './OutlineAi.tsx'
import type { EditorDrafts } from './editor-drafts.ts'

export interface DiaryNavigation {
  tasks?: { items: readonly Todo[]; trash: readonly Todo[]; memo: Memo | null; connect: (ids: number[]) => number }
  open: (day: string, address?: Destination) => void
  target?: Destination
  review?: (tab?: JournalTab) => void
  fromJournal?: boolean
  consumed: () => void
}

interface Props {
  day: string
  text: string
  drafts?: EditorDrafts
  memos: readonly Memo[]
  navigation: DiaryNavigation
  append: (text: string) => boolean
  apply: (next: string) => void
  busy: boolean
}

const tabs = ['主题', '任务', '收藏', 'AI 报告'] as const
type Tab = typeof tabs[number]
const size = 15

export function DiaryTools({ day, text, drafts, memos, navigation, append, apply, busy }: Props) {
  const [panel, setPanel] = useState<'pending' | 'review' | 'tasks' | null>(null)
  const [tab, setTab] = useState<Tab>('主题')
  const [q, setQ] = useState('')
  const [state, setState] = useState('全部状态')
  const [page, setPage] = useState(0)
  const [from, setFrom] = useState(day.slice(0, 4) + '-01-01')
  const [to, setTo] = useState(day.slice(0, 4) + '-12-31')
  const [kind, setKind] = useState<Report>('周报')
  const [period, setPeriod] = useState(reportPeriod(day, '周报'))
  const [report, setReport] = useState('')
  const [preview, setPreview] = useState<string | null>(null)
  const [source, setSource] = useState(shiftDay(day, -1))
  const [excluded, setExcluded] = useState<string[]>([])
  const [revision, update] = useState(0)
  const [error, setError] = useState('')
  const yesterday = shiftDay(day, -1)
  const open = (next: string, address?: Destination) => {
    if (busy || !next) return
    setPanel(null)
    navigation.open(next, address)
  }
  useEffect(() => {
    const switchDay = (e: KeyboardEvent) => {
      if (!e.altKey || e.ctrlKey || e.metaKey || e.isComposing || e.repeat || busy) return
      if (e.key !== 'PageUp' && e.key !== 'PageDown') return
      e.preventDefault()
      navigation.open(shiftDay(day, e.key === 'PageUp' ? -1 : 1))
    }
    window.addEventListener('keydown', switchDay)
    return () => window.removeEventListener('keydown', switchDay)
  }, [day, navigation, busy])

  const sources = useMemo(() => {
    const map = panel ? diarySources(memos, drafts) : new Map<string, string>()
    map.delete(day)
    return map
  }, [panel, memos, drafts, day])
  const previous = useMemo(() => [...sources.keys()].filter((date) => date < day)
    .sort().reverse().find((date) => withoutDate(date, sources.get(date)!).text), [sources, day])
  const past = useMemo(() => panel === 'review' && (tab === '主题' || tab === '任务')
    ? [...sources].filter(([date]) => (!from || date >= from) && (!to || date <= to))
      .map(([date, body]) => indexDay({ day: date, text: body })) : [], [sources, from, to, tab, panel])
  const pending = useMemo(() => {
    const body = sources.get(source)
    return panel === 'pending' && body ? pendingTasks({ day: source, text: body }, { day, text }) : []
  }, [sources, source, day, text, panel])
  const chosen = pending.filter((task) => !excluded.includes(nodeRef(task)))
  const savedStars = drafts?.get('pref:node-stars')
  const bookmarks = useMemo(() => drafts?.preference<Bookmark[]>('node-stars', []) ?? [], [drafts, savedStars, revision])
  const results = useMemo(() => {
    if (panel !== 'review' || tab === 'AI 报告') return []
    const within = (entry: { day: string }) => (!from || entry.day >= from) && (!to || entry.day <= to)
    if (tab === '收藏') return bookmarks.filter((b) => within(b) && b.title.toLowerCase().includes(q.trim().toLowerCase()))
    const entries = within({ day }) ? [...past, indexDay({ day, text })] : past.slice()
    return entries.sort((a, b) => b.day.localeCompare(a.day)).flatMap((d) => reviewRows(d, tab === '主题' ? 'topic' : 'task', q))
      .filter((hit) => tab !== '任务' || state === '全部状态' || hit.task === (state === '已完成'))
  }, [panel, tab, from, to, q, past, day, text, state, bookmarks])
  const last = Math.max(0, Math.ceil(results.length / size) - 1)
  const currentPage = Math.min(page, last)
  const add = (content: string) => {
    if (!append(content)) { setError('请先结束正文中的代码块，再追加内容。'); return }
    setPanel(null)
    setReport('')
  }
  const toggle = (next: typeof panel) => {
    setError('')
    setReport('')
    setPreview(null)
    setSource(yesterday)
    setExcluded([])
    setPanel(panel === next ? null : next)
  }
  return <div className="fl-diary-tools">
    <nav aria-label="日记导航" className="fl-day-actions">
      <button type="button" aria-label="前一天" title="前一天 · Alt + PageUp" disabled={busy} onClick={() => open(yesterday)}>‹</button>
      <label className="fl-day-date">
        <input type="date" aria-label="选择日记日期" value={day} disabled={busy} onChange={(e) => open(e.target.value)} />
        周{'日一二三四五六'[new Date(day + 'T12:00:00').getDay()]}
      </label>
      <button type="button" aria-label="后一天" title="后一天 · Alt + PageDown" disabled={busy} onClick={() => open(shiftDay(day, 1))}>›</button>
      <button type="button" disabled={busy || day === dayOf(new Date())} onClick={() => open(dayOf(new Date()))}>今天</button>
      <span className="fl-day-divider" />
      <button type="button" aria-expanded={panel === 'pending'} onClick={() => toggle('pending')}>昨日待办</button>
      <button type="button" aria-expanded={panel === 'review'} onClick={() => toggle('review')}>跨日汇总</button>
      {navigation.tasks && <button type="button" aria-expanded={panel === 'tasks'} onClick={() => toggle('tasks')}>关联 TODO</button>}
      {navigation.review && <button type="button" disabled={busy} onClick={() => navigation.review?.()}>
        {navigation.fromJournal ? '返回日记回顾' : '日记回顾'}
      </button>}
    </nav>
    {panel === 'tasks' && navigation.tasks && <DiaryTasks tasks={navigation.tasks} day={day} text={text} busy={busy}
      insert={add} />}
    {panel === 'pending' && <section className="fl-day-panel" aria-label="昨日待办">
      <div className="fl-day-actions">
        <strong>{pending.length} 项可延续</strong>
        <input type="date" aria-label="待办来源日期" max={yesterday} value={source} onChange={(e) => {
          if (!e.target.value || e.target.value > yesterday) return
          setSource(e.target.value)
          setExcluded([])
          setError('')
        }} />
        {previous && previous !== source && <button type="button" onClick={() => {
          setSource(previous)
          setExcluded([])
        }}>上篇日记 · {previous}</button>}
        <button type="button" onClick={() => open(source)}>查看来源</button>
        {!!pending.length && <button type="button" className="fl-day-end"
          onClick={() => setExcluded(chosen.length === pending.length ? pending.map(nodeRef) : [])}>
          {chosen.length === pending.length ? '取消全选' : '全选'}
        </button>}
      </div>
      {!pending.length && <p>没有可导入的待办。已完成和本篇已有的任务会自动跳过。</p>}
      <div className="fl-day-results">{pending.map((task) => <label className="fl-day-check" key={nodeRef(task)}>
        <input type="checkbox" checked={!excluded.includes(nodeRef(task))} onChange={(e) => setExcluded(
          e.target.checked ? excluded.filter((v) => v !== nodeRef(task)) : [...excluded, nodeRef(task)])} />
        {task.title}{task.project && <small>{task.project}</small>}
      </label>)}</div>
      <div className="fl-day-actions">
        <button className="fl-day-primary" type="button" disabled={!chosen.length || busy}
          onClick={() => {
            const next = carryTasks({ day, text }, chosen)
            if (next === null) { setError('请先结束正文中的代码块，再导入待办。'); return }
            apply(next)
            toggle(null)
          }}>导入选中项（{chosen.length}）</button>
        {!!pending.length && <small>保留项目层级，可撤销</small>}
        <button type="button" onClick={() => toggle(null)}>取消</button>
      </div>
    </section>}
    {panel === 'review' && <section className="fl-day-panel" aria-label="跨日汇总">
      <div className="fl-day-actions">
        {tabs.map((name) => <button type="button" key={name} aria-pressed={tab === name}
          onClick={() => { setTab(name); setPage(0); setReport(''); setPreview(null); setQ(''); setError('') }}>{name}</button>)}
        <button className="fl-day-end" type="button" aria-label="关闭汇总" onClick={() => toggle(null)}>×</button>
      </div>
      {preview !== null ? <div>
        <p>已汇总全部匹配页。下方内容可编辑，下载的 Markdown 文件为明文。</p>
        <textarea aria-label="汇总导出预览" value={preview} onChange={(e) => setPreview(e.target.value)} />
        <div className="fl-day-actions">
          <button type="button" disabled={!preview.trim()} className="fl-day-primary" onClick={() => {
            downloadText(`日记${tab}-${from || '起始'}-${to || '至今'}.md`, preview, 'text/markdown')
          }}>下载 Markdown</button>
          <button type="button" disabled={!preview.trim()} onClick={async () => {
            try { await navigator.clipboard.writeText(preview); setError('已复制汇总内容。') }
            catch { setError('请选中预览内容并手动复制。') }
          }}>复制汇总</button>
          <button type="button" onClick={() => { setPreview(null); setError('') }}>返回筛选</button>
        </div>
      </div> : tab === 'AI 报告' ? report
        ? <OutlineAi action={kind} text={report} close={() => setReport('')} append={busy ? undefined : add} />
        : <div className="fl-day-actions">
            <select aria-label="报告类型" value={kind} onChange={(e) => {
              const type = e.target.value as Report
              setKind(type)
              setPeriod(reportPeriod(day, type))
              setError('')
            }}>{['周报', '月报', '年度总结'].map((k) => <option key={k}>{k}</option>)}</select>
            <input type="date" aria-label="报告开始" value={period[0]} onChange={(e) => setPeriod([e.target.value, period[1]])} />
            至
            <input type="date" aria-label="报告结束" value={period[1]} onChange={(e) => setPeriod([period[0], e.target.value])} />
            <button type="button" className="fl-day-primary" disabled={!period[0] || !period[1] || period[0] > period[1]}
              onClick={() => {
                const entries = [...sources, [day, text] as const].filter(([date]) => date >= period[0] && date <= period[1])
                  .sort(([a], [b]) => b.localeCompare(a)).map(([date, raw]) => withoutDate(date, raw)).filter((e) => e.text)
                const body = reportText(entries, ...period)
                setError(body ? '' : '这段时间还没有日记正文。')
                setReport(body)
              }}>预览发送内容</button>
          </div>
        : <>
          <div className="fl-day-actions">
            <input aria-label="汇总开始" type="date" value={from} onChange={(e) => { setFrom(e.target.value); setPage(0) }} />
            至
            <input aria-label="汇总结束" type="date" value={to} onChange={(e) => { setTo(e.target.value); setPage(0) }} />
            <button type="button" onClick={() => { setFrom(''); setTo(''); setPage(0) }}>全部日期</button>
            <input type="search" aria-label="筛选汇总" placeholder={tab === '任务' ? '搜索项目或任务' : '输入主题，如工作记录'}
              value={q} onChange={(e) => { setQ(e.target.value); setPage(0) }} />
            {tab === '任务' && <select aria-label="完成状态" value={state} onChange={(e) => { setState(e.target.value); setPage(0) }}>
              <option>全部状态</option><option>未完成</option><option>已完成</option>
            </select>}
          </div>
          {!results.length && <p>{from && to && from > to ? '开始日期不能晚于结束日期。' : tab === '收藏'
            ? '没有符合条件的收藏。用大纲项的行首菜单收藏节点。' : '没有符合条件的日记条目。'}</p>}
          <div className="fl-day-results" key={JSON.stringify([tab, q, from, to, currentPage, state])}>
            {results.slice(currentPage * size, (currentPage + 1) * size).map((entry) => {
              const hit = entry as Partial<DiaryHit>
              return <div key={nodeRef(entry)} className="fl-day-hit">
                <button type="button" onClick={() => open(entry.day, entry)}>
                  <small>{entry.day} {hit.project}</small>
                  <span>{hit.task === true ? '☑ ' : hit.task === false ? '☐ ' : ''}{outlineText(hit.body ?? entry.title)}</span>
                </button>
                {tab === '收藏' && <button type="button" onClick={() => {
                  void drafts?.savePreference('node-stars', bookmarks.filter((b) => nodeRef(b) !== nodeRef(entry)))
                  update(revision + 1)
                }}>取消收藏</button>}
              </div>
            })}
          </div>
          {!!results.length && <div className="fl-day-actions">
            <small>共 {results.length} 项 · {currentPage + 1} / {last + 1} 页</small>
            <button type="button" className="fl-day-end" onClick={() => setPreview(reviewMarkdown(results))}>导出筛选结果</button>
            {last > 1 && <select aria-label="汇总跳页" value={currentPage} onChange={(e) => setPage(Number(e.target.value))}>
              {Array.from({ length: last + 1 }, (_, i) => <option key={i} value={i}>{i + 1} 页 · {results[i * size]?.day}</option>)}
            </select>}
            <button type="button" disabled={!currentPage} onClick={() => setPage(currentPage - 1)}>上一页</button>
            <button type="button" disabled={currentPage === last} onClick={() => setPage(currentPage + 1)}>下一页</button>
          </div>}
        </>}
    </section>}
    {error && <div role="status">{error}</div>}
  </div>
}

function DiaryTasks({ tasks, day, text, busy, insert }: {
  tasks: NonNullable<DiaryNavigation['tasks']>; day: string; text: string; busy: boolean
  insert: (content: string) => void
}) {
  const [selected, setSelected] = useState<string[]>([])
  const [notice, setNotice] = useState('')
  const flat = flattenTodos(tasks.items).map(entry => entry.todo)
  const deleted = flattenTodos(tasks.trash).map(entry => entry.todo)
  const rows = todoLinks(tasks.memo?.id ?? '', day, text)
  const saved = tasks.memo && withoutDate(day, tasks.memo.content).text === withoutDate(day, text).text
  const status = (title: string) => {
    const matches = (task: Todo) => task.source?.day === day && task.source.text === title
    if (rows.filter(r => r.source.text === title).length > 1) return '同名任务，请先区分标题'
    if (flat.some(matches)) return '已关联'
    if (deleted.some(matches)) return '已在回收站'
    return ''
  }
  const ids = rows.filter(r => selected.includes(r.source.text) && !status(r.source.text)).map(r => r.source.at)
  const pending = flat.filter(t => !t.completedAt && (t.plan === day || t.due === day))
  const done = flat.filter(t => t.completedAt && dayOf(new Date(t.completedAt)) === day)
  const summary = (label: string, items: Todo[]) => {
    const lines = items.map(t => '- ' + (t.completedAt ? '✓ ' : '○ ') + t.content.replace(/\s*\n\s*/g, ' '))
    const fresh = lines.filter(line => !text.split('\n').includes(line))
    return <div><b>{label} · {items.length}</b>
      <button type="button" disabled={busy || !fresh.length} onClick={() => insert(['### ' + label, ...fresh].join('\n'))}>
        插入{label}
      </button>
      {fresh.length > 0 && <p>{fresh.join('　')}</p>}
    </div>
  }
  return <section className="fl-day-panel fl-task-diary" aria-label="关联 TODO">
    <strong>选中日记任务加入 TODO</strong>
    {rows.length === 0 && <p>在 Markdown 里输入「- [ ] 任务」，或在大纲里添加任务。</p>}
    {rows.map(({ source, done }) => <label key={source.at}>
      <input type="checkbox" checked={selected.includes(source.text)} disabled={!!status(source.text)}
        onChange={e => setSelected(e.target.checked ? [...selected, source.text] : selected.filter(v => v !== source.text))} />
      {done && '✓ '}{source.text} <small>{status(source.text)}</small>
    </label>)}
    <div className="fl-day-actions">
      <button type="button" disabled={!ids.length || !saved || busy} onClick={() => {
        const count = tasks.connect(ids)
        setSelected([])
        setNotice('已关联 ' + count + ' 项')
      }}>加入 TODO（{ids.length}）</button>
      <span role="status">{!saved && rows.length ? '日记保存后即可关联' : notice}</span>
    </div>
    <p>关联后双向同步勾选状态。下面可插入当天摘要，摘要不会生成新任务。</p>
    {summary('当天待办', pending)}
    {summary('当天已完成', done)}
  </section>
}
