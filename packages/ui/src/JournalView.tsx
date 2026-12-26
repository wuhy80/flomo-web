import { useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { dayOf, nodeRef, randomWalk } from '@flomo/core'
import type { Memo, TagStat } from '@flomo/core'
import { annualKeywords, annualReview, isAnniversary, journalDays, journalSearch, memoDay, resolveStars, walkPool } from './journal.ts'
import type { Destination, JournalDay, JournalResult, WalkFilter } from './journal.ts'
import type { Bookmark } from './diary-review.ts'
import { diarySources } from './diary-review.ts'
import type { FlomoSession } from './session.ts'
import type { FeedProps } from './Feed.tsx'
import { Feed } from './Feed.tsx'
import { diaryDayOf } from './views.ts'
import { DiaryExport } from './ArchiveTools.tsx'

const tabs = ['月度时间轴', '那年今日', '年度回顾', '日记书签', '跨日搜索', '批量导出'] as const
export type JournalTab = typeof tabs[number]
export interface JournalState {
  tab: JournalTab
  date: string
  query: string
  page: number
  scope: string
}
export function journalState(date = dayOf(new Date()), tab: JournalTab = '月度时间轴'): JournalState {
  return { date, tab, query: '', page: 0, scope: '' }
}

const pageSize = 15

function excerpt(text: string, query: string) {
  const i = text.toLocaleLowerCase().indexOf(query.trim().toLocaleLowerCase())
  if (i < 0 || !query.trim()) return text
  const end = i + query.trim().length
  return <>{text.slice(0, i)}<mark>{text.slice(i, end)}</mark>{text.slice(end)}</>
}

export function JournalView({ memos, session, state, change, open }: {
  memos: readonly Memo[]; session: FlomoSession; state: JournalState
  change: (state: JournalState) => void
  open: (day: string, target?: Destination) => void
}) {
  const { date, tab, query, scope } = state
  const panel = useRef<HTMLElement>(null)
  const { drafts } = session
  const [stars, setStars] = useState(() => drafts?.preference<Bookmark[]>('node-stars', []) ?? [])
  const [notice, setNotice] = useState('')
  const entries = useMemo(() => diarySources(memos, drafts), [memos, drafts])
  const update = (patch: Partial<JournalState>) => {
    setNotice('')
    change({ ...state, page: 0, ...patch })
  }
  const year = date.slice(0, 4)
  const month = date.slice(0, 7)
  const years = useMemo(() => [...new Set([year, dayOf(new Date()).slice(0, 4),
    ...Array.from(entries.keys(), day => day.slice(0, 4))])].sort().reverse(), [year, entries])
  const annual = tab === '年度回顾'
  const timeline = tab === '月度时间轴'
  const anniversary = tab === '那年今日'
  const saved = tab === '日记书签'
  const search = tab === '跨日搜索'
  const exporting = tab === '批量导出'
  const filter = useDeferredValue(query.trim())
  const days = useMemo(() => {
    if (exporting) return []
    const marked = saved && new Set(stars.map(s => s.day))
    return journalDays(entries, drafts, day => {
      if (marked) return marked.has(day)
      if (anniversary) return isAnniversary(day, date)
      return day.startsWith(timeline ? month : annual ? year : scope)
    })
  }, [entries, drafts, saved, stars, exporting, anniversary, date, timeline, month, annual, year, scope])
  const report = useMemo(() => annual ? annualReview(days, year) : null, [annual, days, year])
  const [keywords, setKeywords] = useState<Array<[string, number]>>()
  useEffect(() => {
    setKeywords(undefined)
    if (!report) return
    const controller = new AbortController()
    void annualKeywords(report.days, controller.signal).then(words => {
      if (!controller.signal.aborted) setKeywords(words)
    })
    return () => controller.abort()
  }, [report])
  const matches = useMemo(() => {
    if (saved) return resolveStars(days, stars).filter(b => b.day.startsWith(scope) &&
      (b.snippet + ' ' + b.day).toLocaleLowerCase().includes(filter.toLocaleLowerCase()))
    if (search) return journalSearch(days, filter)
    if (report) return journalSearch(report.days, '', true)
    return []
  }, [saved, days, stars, scope, filter, search, report])
  const size = timeline || anniversary ? days.length : matches.length
  const pages = Math.ceil(size / pageSize)
  const page = Math.max(0, Math.min(pages - 1, state.page))
  const offset = page * pageSize
  useLayoutEffect(() => {
    const el = panel.current
    if (el && el.getBoundingClientRect().top < 0) el.scrollIntoView({ block: 'start' })
  }, [page, tab, date, scope])
  const range = (n: number) => {
    const next = new Date(month + '-01T12:00:00')
    next.setMonth(next.getMonth() + n)
    update({ date: dayOf(next) })
  }
  const jump = (entry: JournalResult) => open(entry.day, { day: entry.day, at: entry.at, token: entry.token, match: entry.match })
  const remove = (entry: JournalResult) => {
    const next = stars.filter(b => nodeRef(b) !== nodeRef(entry))
    setStars(next)
    void drafts?.savePreference('node-stars', next).then(ok => { if (!ok) setNotice('本机存储不可用，移除仅本次有效。') })
  }
  const timelineRow = (entry: JournalDay) => <button type="button" key={entry.day} className="fl-journal-entry"
    onClick={() => open(entry.day)}>
    <time dateTime={entry.day}><b>{anniversary ? entry.day.slice(0, 4) : entry.day.slice(-2)}</b>
      {anniversary ? Number(year) - Number(entry.day.slice(0, 4)) + ' 年前' :
        '周' + '日一二三四五六'[new Date(entry.day + 'T12:00:00').getDay()]}</time>
    <span><strong>{entry.summary}</strong>
      <small>{entry.draft && '本机草稿 · '}{entry.rows.length} 段
        {!!entry.tasks && ' · 已完成 ' + entry.done + '/' + entry.tasks}
        {entry.tags.slice(0, 3).map(tag => <em key={tag}>#{tag}</em>)}
      </small>
    </span>
  </button>
  const barMax = Math.max(1, ...(report?.months ?? []))
  const monthPicker = <input type="month" aria-label="回顾月份" value={month} min="0100-01" max="9999-12"
    onChange={e => { if (e.target.validity.valid && e.target.value) update({ date: e.target.value + '-01' }) }} />
  const yearPicker = <select aria-label="回顾年份" value={year} onChange={e => update({ date: e.target.value + date.slice(4, 7) + '-01' })}>
    {years.map(y => <option key={y} value={y}>{y} 年</option>)}
  </select>
  return <section className="fl-journal" aria-label="日记回顾" ref={panel}>
    <nav aria-label="回顾方式" className="fl-day-actions">
      {tabs.map(t => <button type="button" key={t} aria-pressed={tab === t}
        onClick={() => update({ tab: t, query: '', scope: '' })}>{t}</button>)}
    </nav>
    <div className="fl-day-actions fl-journal-filter">
      {timeline && <>
        <button type="button" aria-label="上个月" disabled={month === '0100-01'} onClick={() => range(-1)}>‹</button>
        {monthPicker}
        <button type="button" aria-label="下个月" disabled={month === '9999-12'} onClick={() => range(1)}>›</button>
        <button type="button" onClick={() => update({ date: dayOf(new Date()) })}>本月</button>
        <small className="fl-day-end">{size} 天 · {days.reduce((s, d) => s + d.done, 0)} 项已完成</small>
      </>}
      {anniversary && <>
        <input type="date" aria-label="那年今日参考日期" min="0100-01-01" max="9999-12-31" value={date}
          onChange={e => { if (e.target.validity.valid && e.target.value) update({ date: e.target.value }) }} />
        <button type="button" onClick={() => update({ date: dayOf(new Date()) })}>今天</button>
        <small className="fl-day-end">往年同一天 · {size} 篇</small>
      </>}
      {annual && yearPicker}
      {(saved || search) && <>
        <select aria-label="筛选日记年份" value={scope} onChange={e => update({ scope: e.target.value })}>
          <option value="">所有年份</option>
          {years.map(y => <option key={y} value={y}>{y} 年</option>)}
        </select>
        <input type="search" autoFocus={search} aria-label={saved ? '搜索书签' : '搜索所有日记'}
          value={query} onChange={e => update({ query: e.target.value })} placeholder={saved ? '搜索书签或日期' : '输入正文、备注或代码中的文字'} />
        <small>{size} 处</small>
      </>}
      {exporting && <>
        <select aria-label="导出范围" value={scope} onChange={e => update({ scope: e.target.value })}>
          <option value="">按月</option><option value="year">按年</option><option value="all">全部日记</option>
        </select>
        {scope === '' ? monthPicker : scope === 'year' ? yearPicker : null}
      </>}
    </div>
    {report && <>
      <div className="fl-journal-stats">
        <span><b>{report.days.length}</b>记录天数</span>
        <span><b>{report.letters.toLocaleString()}</b>正文约字数</span>
        <span><b>{report.done} / {report.tasks}</b>已完成 / 全部待办</span>
      </div>
      <h3>每月记录天数</h3>
      <div className="fl-journal-chart">
        {report.months.map((days, i) => <button type="button" key={i} aria-label={i + 1 + '月，记录 ' + days + ' 天'}
          onClick={() => update({ tab: '月度时间轴', date: year + '-' + String(i + 1).padStart(2, '0') + '-01' })}>
          <small>{days || ''}</small><i style={{ height: (days ? 6 + days * 68 / barMax : 2) + 'px' }} />{i + 1}月
        </button>)}
      </div>
      {!keywords ? <p role="status">正在本机统计年度关键词…</p> : !!keywords.length && <>
        <h3>年度关键词 <small>按出现天数统计，点击查找原文</small></h3>
        <div className="fl-day-actions">{keywords.map(([word, n]) => <button key={word} type="button"
          onClick={() => update({ tab: '跨日搜索', scope: year, query: word })}>{word} <small>{n}</small></button>)}</div>
      </>}
      <h3>完成事项 <small>{report.done} 项</small></h3>
    </>}
    {exporting ? <DiaryExport memos={memos} session={session} period={scope === 'all' ? '' : scope === 'year' ? year : month} /> :
      timeline || anniversary ? <div>{days.slice(offset, offset + pageSize).map(timelineRow)}</div> :
      <div>{matches.slice(offset, offset + pageSize).map(hit => <div className="fl-day-hit" key={nodeRef(hit)}>
        <button type="button" onClick={() => jump(hit)}>
          <small>{hit.day}{hit.stale && ' · 原段落已改动，打开当天日记'}</small>
          <span>{excerpt(hit.snippet, filter)}</span>
        </button>
        {saved && <button type="button" onClick={() => remove(hit)}>移除书签</button>}
      </div>)}</div>}
    {!exporting && !size && <div className="fl-empty">{timeline ? '这个月还没有日记。' : anniversary ? '往年这一天还没有写过日记。' :
      annual ? '这年还没有已完成的日记待办。' : saved ? '没有匹配的书签。在 Markdown 段落菜单添加书签，或在大纲中收藏节点。' :
        filter ? '没有匹配的段落。' : '输入关键词，点击结果可直接跳到日记中的对应段落。'}</div>}
    {pages > 1 && <div className="fl-day-actions">
      <button type="button" disabled={!page} onClick={() => update({ page: page - 1 })}>上一页</button>
      <select aria-label="日记回顾页码" value={page} onChange={e => update({ page: Number(e.target.value) })}>
        {Array.from({length: pages}, (_, i) => <option key={i} value={i}>第 {i + 1} / {pages} 页 · {(timeline || anniversary ? days : matches)[i * pageSize]?.day}</option>)}
      </select>
      <button type="button" disabled={page + 1 >= pages} onClick={() => update({ page: page + 1 })}>下一页</button>
    </div>}
    {notice && <p role="status">{notice}</p>}
    {saved && <p>书签与大纲收藏共用，加密保存在当前浏览器。完整备份会附上本机书签。</p>}
  </section>
}

const initial: WalkFilter = { year: '', month: '', tag: '' }
export function RandomView({ memos, tags, handlers }: {
  memos: readonly Memo[]; tags: readonly TagStat[]; handlers: Omit<FeedProps, 'memos'>
}) {
  const [filter, setFilter] = useState(initial)
  const pool = useMemo(() => walkPool(memos, filter), [memos, filter])
  const [seen, setSeen] = useState<string[]>([])
  const years = [...new Set(memos.map(m => memoDay(m).slice(0, 4)))].sort().reverse()
  const update = (patch: Partial<WalkFilter>) => { setFilter({ ...filter, ...patch }); setSeen([]) }
  const current = useMemo(() => pool.find(m => m.id === seen.at(-1)) ?? randomWalk(pool), [pool, seen])
  useEffect(() => {
    if (current && seen.at(-1) !== current.id) setSeen([current.id])
  }, [current, seen])
  const choices = useMemo(() => {
    const names = new Set<string>()
    for (const { tag, count } of tags) {
      if (!count) continue
      if (diaryDayOf(tag)) { names.add('日记'); continue }
      const parts = tag.split('/')
      for (let i = 1; i <= parts.length; i++) names.add(parts.slice(0, i).join('/'))
    }
    return [...names]
  }, [tags])
  return <>
    <div className="fl-day-actions fl-walk">
      <select aria-label="漫步年份" value={filter.year} onChange={e => update({ year: e.target.value })}>
        <option value="">所有年份</option>{years.map(y => <option key={y} value={y}>{y} 年</option>)}
      </select>
      <select aria-label="漫步月份" value={filter.month} onChange={e => update({ month: e.target.value })}>
        <option value="">所有月份</option>
        {Array.from({length: 12}, (_, i) => <option key={i} value={String(i + 1).padStart(2, '0')}>{i + 1} 月</option>)}
      </select>
      <select aria-label="漫步标签" value={filter.tag} onChange={e => update({ tag: e.target.value })}>
        <option value="">所有标签</option>
        {choices.map(tag => <option key={tag} value={tag}>#{tag}</option>)}
      </select>
      <button type="button" onClick={() => update(initial)}>重置</button>
      <small>{pool.length} 条</small>
    </div>
    {current ? <>
      <div className="fl-card-lg"><Feed memos={[current]} {...handlers} /></div>
      <button type="button" className="fl-button" disabled={pool.length < 2} onClick={() => {
        const ids = new Set(pool.map(m => m.id))
        const past = [...new Set([...seen, current.id])].filter(id => ids.has(id))
        const skip = past.length >= pool.length ? [current.id] : past
        const next = randomWalk(pool, skip)
        if (next) setSeen([...skip, next.id])
      }}>再抽一条</button>
    </> : <div className="fl-empty">没有匹配的记录，请调整筛选条件。</div>}
  </>
}
