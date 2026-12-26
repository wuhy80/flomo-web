import { useEffect, useMemo, useState } from 'react'
import { dayOf, nodeRef } from '@flomo/core'
import type { Memo, NodeAddress } from '@flomo/core'
import { carryText, diaryDays, pendingTasks, reportPeriod, reportText, reviewRows, shiftDay } from './diary-review.ts'
import type { Bookmark, DiaryHit, Report } from './diary-review.ts'
import { OutlineAi } from './OutlineAi.tsx'
import type { EditorDrafts } from './editor-drafts.ts'

export interface DiaryNavigation {
  open: (day: string, address?: NodeAddress) => void
  target?: NodeAddress
  consumed: () => void
}

interface Props {
  day: string
  text: string
  drafts?: EditorDrafts
  memos: readonly Memo[]
  navigation: DiaryNavigation
  append: (text: string) => boolean
  busy: boolean
}

const tabs = ['主题', '任务', '收藏', 'AI 报告'] as const
type Tab = typeof tabs[number]
const size = 15

export function DiaryTools({ day, text, drafts, memos, navigation, append, busy }: Props) {
  const [panel, setPanel] = useState<'pending' | 'review' | null>(null)
  const [tab, setTab] = useState<Tab>('主题')
  const [q, setQ] = useState('')
  const [state, setState] = useState('全部状态')
  const [page, setPage] = useState(0)
  const [from, setFrom] = useState(day.slice(0, 4) + '-01-01')
  const [to, setTo] = useState(day.slice(0, 4) + '-12-31')
  const [kind, setKind] = useState<Report>('周报')
  const [period, setPeriod] = useState(reportPeriod(day, '周报'))
  const [report, setReport] = useState('')
  const [excluded, setExcluded] = useState<string[]>([])
  const [revision, update] = useState(0)
  const [error, setError] = useState('')
  const yesterday = shiftDay(day, -1)
  const open = (next: string, address?: NodeAddress) => {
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

  const entries = useMemo(() => panel ? diaryDays(memos, { day, text }, drafts) : [], [memos, day, text, panel, drafts])
  const pending = useMemo(() => {
    const previous = entries.find((d) => d.day === yesterday)
    return previous ? pendingTasks(previous, { day, text }) : []
  }, [entries, yesterday, day, text])
  const chosen = pending.filter((task) => !excluded.includes(nodeRef(task)))
  const bookmarks = drafts?.preference<Bookmark[]>('node-stars', []) ?? []
  const results = useMemo(() => {
    if (panel !== 'review' || tab === 'AI 报告') return []
    const within = (entry: { day: string }) => (!from || entry.day >= from) && (!to || entry.day <= to)
    if (tab === '收藏') return bookmarks.filter((b) => within(b) && b.title.toLowerCase().includes(q.trim().toLowerCase()))
    return entries.filter(within).flatMap((d) => reviewRows(d, tab === '主题' ? 'topic' : 'task', q))
      .filter((hit) => tab !== '任务' || state === '全部状态' || hit.task === (state === '已完成'))
  }, [panel, tab, from, to, q, entries, state, bookmarks, revision])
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
    </nav>
    {panel === 'pending' && <section className="fl-day-panel" aria-label="昨日待办">
      <div className="fl-day-actions">
        <strong>{yesterday} · {pending.length} 项可延续</strong>
        <button type="button" onClick={() => open(yesterday)}>查看来源</button>
      </div>
      {!pending.length && <p>没有可导入的待办。已完成和本篇已有的任务会自动跳过。</p>}
      {pending.map((task) => <label className="fl-day-check" key={nodeRef(task)}>
        <input type="checkbox" checked={!excluded.includes(nodeRef(task))} onChange={(e) => setExcluded(
          e.target.checked ? excluded.filter((v) => v !== nodeRef(task)) : [...excluded, nodeRef(task)])} />
        {task.title}{task.project && <small>{task.project}</small>}
      </label>)}
      <div className="fl-day-actions">
        <button className="fl-day-primary" type="button" disabled={!chosen.length || busy}
          onClick={() => add(carryText(chosen))}>导入选中项（{chosen.length}）</button>
        <button type="button" onClick={() => toggle(null)}>取消</button>
      </div>
    </section>}
    {panel === 'review' && <section className="fl-day-panel" aria-label="跨日汇总">
      <div className="fl-day-actions">
        {tabs.map((name) => <button type="button" key={name} aria-pressed={tab === name}
          onClick={() => { setTab(name); setPage(0); setReport(''); setQ(''); setError('') }}>{name}</button>)}
        <button className="fl-day-end" type="button" aria-label="关闭汇总" onClick={() => toggle(null)}>×</button>
      </div>
      {tab === 'AI 报告' ? report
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
          <div className="fl-day-results">
            {results.slice(currentPage * size, (currentPage + 1) * size).map((entry) => {
              const hit = entry as Partial<DiaryHit>
              return <div key={nodeRef(entry)} className="fl-day-hit">
                <button type="button" onClick={() => open(entry.day, entry)}>
                  <small>{entry.day} {hit.project}</small>
                  <span>{hit.task === true ? '☑ ' : hit.task === false ? '☐ ' : ''}{hit.body ?? entry.title}</span>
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
            <button type="button" disabled={!currentPage} onClick={() => setPage(currentPage - 1)}>上一页</button>
            <button type="button" disabled={currentPage === last} onClick={() => setPage(currentPage + 1)}>下一页</button>
          </div>}
        </>}
    </section>}
    {error && <div role="status">{error}</div>}
  </div>
}
