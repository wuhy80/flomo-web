import { useEffect, useMemo, useRef, useState } from 'react'
import {
  RATINGS, dayOf, lessonMemo, parseLesson, readingOf, readings, recentReadings,
  type Reading, type Rating, type Memo, withReflection,
} from '@flomo/core'
import { MarkdownBody } from './MarkdownBody.tsx'
import { InboxControls, useInbox } from './LearningInbox.tsx'
import type { FlomoSession } from './session.ts'
import { pageBounds } from './feed-pages.ts'
import example from './learning-example.json'
import { learningStyles } from './learning-styles.ts'

const sample = readingOf(lessonMemo(parseLesson(JSON.stringify(example))))!
const tabs = ['今日阅读', '认知书架', '七日回顾'] as const
type Tab = typeof tabs[number]
const palette = ['#42816e', '#ac6b38', '#596ead', '#966285', '#428099', '#846748']

function CoverArt() {
  return <svg aria-hidden="true" className="lr-art" viewBox="0 0 260 202" fill="none">
    <circle cx="134" cy="102" r="86" stroke="currentColor" strokeDasharray="2 5" />
    <circle cx="134" cy="102" r="61" stroke="currentColor" strokeOpacity=".4" />
    <circle cx="134" cy="102" r="36" fill="#ecae55" />
    <ellipse cx="134" cy="102" rx="125" ry="36" stroke="currentColor" transform="rotate(-28 134 102)" />
    <path d="M25 166 206 26M48 80l158 84" stroke="currentColor" strokeOpacity=".55" />
    <circle cx="55" cy="163" r="8" fill="currentColor" />
    <circle cx="192" cy="83" r="5" fill="currentColor" />
    <path d="M52 23v26M39 36h26M216 132v18M207 141h18" stroke="currentColor" strokeWidth="2" />
  </svg>
}

function Quiz({ entry, session }: { entry: Reading; session?: FlomoSession }) {
  const [answers, setAnswers] = useState(() => entry.feedback?.answers ?? ['', '', ''])
  const [rating, setRating] = useState<Rating | undefined>(entry.feedback?.rating)
  const [status, setStatus] = useState('')
  const [saving, setSaving] = useState(false)
  const base = useRef(entry.memo.content)

  async function save() {
    if (!session || !rating) return
    const state = session.getSnapshot()
    const latest = state.memos.find(m => m.id === entry.memo.id)
    if (!latest || latest.content !== base.current || state.status !== 'unlocked') {
      setStatus('原笔记已变化，请先保留答案并重新打开。')
      return
    }
    if (session.drafts?.get('memo:' + latest.id) || session.drafts?.tabNotice) {
      setStatus('另有笔记草稿或其他标签页已同步，请核对后再保存。')
      return
    }
    if (state.offline || state.authFailed) { setStatus('请先恢复保险库同步。'); return }
    setSaving(true)
    try {
      const content = withReflection(entry, { rating, answers })
      session.edit(latest.id, content, 'markdown')
      base.current = content
      await session.save()
      setStatus(session.getSnapshot().error ? '已记录，等待同步，请在上方重试。' : '自测记录已保存到原笔记。')
    } catch { setStatus('保存失败，请保留答案并重试。') }
    finally { setSaving(false) }
  }

  return <section className="lr-quiz">
    <h3>三道自测</h3>
    {entry.quiz.map((q, index) => <div className="lr-question" key={q.question}>
      <label>{index + 1}. {q.question}
        <textarea rows={2} value={answers[index]} maxLength={1600} disabled={saving} placeholder="先说说你的理解…"
          onChange={e => {
            const next = answers.slice()
            next[index] = e.target.value
            setAnswers(next)
            setStatus('')
          }} />
      </label>
      <details><summary>查看参考思路</summary><p>{q.answer}</p></details>
    </div>)}
    {session ? <>
      <div className="lr-actions">
        <span>这篇读起来</span>
        {RATINGS.map(r => <button className="lr-chip" disabled={saving} key={r} aria-pressed={r === rating}
          onClick={() => { setRating(r); setStatus('') }}>{r}</button>)}
        <button className="fl-button fl-button-primary" disabled={!rating || saving} onClick={save}>
          {saving ? '保存中…' : '保存自测'}</button>
      </div>
      <p role="status">{status || '选择难度后可保存，答案可以稍后补充。'}</p>
    </> : <p>样刊仅供体验。收取正式文章后，可将答案和阅读感受保存到笔记。</p>}
  </section>
}

function Reader({ entry, session, open }: { entry: Reading; session?: FlomoSession; open: (id: string) => void }) {
  const readImage = useMemo(() => session?.readImage.bind(session), [session])
  return <article className="lr-paper">
    <div className="lr-meta">{session ? entry.day : '预览样刊'}　·　{entry.domain}　·　约 {Math.max(1, Math.ceil(entry.body.length / 300))} 分钟</div>
    <h2>{entry.title}</h2>
    <div className="lr-row">
      <span>{entry.concept}</span>
      {session && <button className="lr-link" onClick={() => open(entry.memo.id)}>打开原笔记 ↗</button>}
    </div>
    <div className="fl-memo-body"><MarkdownBody content={entry.body} readImage={readImage} /></div>
    {!!entry.quiz.length && <Quiz entry={entry} session={session} />}
  </article>
}

function Shelf({ all, choose }: { all: Reading[]; choose: (id: string) => void }) {
  const [topic, setTopic] = useState('')
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(1)
  const groups = new Map<string, number>()
  for (const r of all) groups.set(r.domain, (groups.get(r.domain) ?? 0) + 1)
  const matches = all.filter(r => (!topic || r.domain === topic) &&
    r.memo.content.toLowerCase().includes(query.trim().toLowerCase()))
  const bounds = pageBounds(matches.length, page, 10)
  return <>
    <section className="lr-panel">
      <div className="lr-row"><h3>知识地图</h3><span>{groups.size} 个领域 · {all.length} 篇</span></div>
      <div className="lr-map">
        {[...groups].map(([domain, count], i) =>
          <button key={domain} aria-pressed={topic === domain} onClick={() => {
            setTopic(domain === topic ? '' : domain); setPage(1)
          }}>
            <strong>{domain}</strong><span>{count} 篇</span>
            <i style={{ width: (count / all.length * 100) + '%', background: palette[i % palette.length] }} />
          </button>)}
      </div>
      <div className="lr-actions">
        <input type="search" value={query} className="fl-input" aria-label="搜索书架" placeholder="搜索标题、概念、正文或日期"
          onChange={e => { setQuery(e.target.value); setPage(1) }} />
        {topic && <button className="lr-chip" onClick={() => { setTopic(''); setPage(1) }}>{topic} ×</button>}
      </div>
    </section>
    <section className="lr-panel">
      {matches.slice(bounds.start, bounds.end).map(r => <button className="lr-entry" key={r.memo.id} onClick={() => choose(r.memo.id)}>
        <span>{r.day}　{r.domain}</span><strong>{r.title}</strong><span>{r.feedback?.rating ?? '阅读'} →</span>
      </button>)}
      {!matches.length && <p>{all.length ? '没有符合条件的文章。' : '收取第一篇后，这里会按领域整理你的文章。'}</p>}
      {bounds.count > 1 && <div className="lr-actions lr-pages">
        <button className="fl-button" disabled={bounds.page === 1} onClick={() => setPage(bounds.page - 1)}>上一页</button>
        {bounds.page} / {bounds.count}
        <button className="fl-button" disabled={bounds.page === bounds.count} onClick={() => setPage(bounds.page + 1)}>下一页</button>
      </div>}
    </section>
  </>
}

function Week({ entries, choose }: { entries: Reading[]; choose: (id: string) => void }) {
  const done = entries.filter(r => r.feedback).length
  const difficult = entries.filter(r => r.feedback?.rating === '有点难')
  return <section className="lr-panel">
    <h3>过去七天，哪些知识还记得？</h3>
    <p>收录 {entries.length} 篇 · {new Set(entries.map(r => r.domain)).size} 个领域 · 已反馈 {done} 篇</p>
    {difficult.length > 0 && <p>优先复习　{difficult.map(r => r.concept).join('、')}</p>}
    {!entries.length && <p>近七天暂无文章，可以从书架重读往期。</p>}
    {entries.map(r => <div key={r.memo.id} className="lr-recap">
      <div className="lr-row"><strong>{r.concept}</strong><button className="lr-link" onClick={() => choose(r.memo.id)}>重读原文 →</button></div>
      <p>{r.day}　·　{r.domain}　·　{r.feedback?.rating ?? '未反馈'}</p>
      {r.quiz[2] && <details><summary>{r.quiz[2].question}</summary>
        {r.feedback?.answers[2] && <p>上次的回答　{r.feedback.answers[2]}</p>}
        <p>参考思路　{r.quiz[2].answer}</p>
      </details>}
    </div>)}
    {entries.length > 1 && <p>跨领域练习　试着把「{entries[0]!.concept}」和「{entries.at(-1)!.concept}」放进同一个生活场景。它们会让你做出什么不同的决定？</p>}
  </section>
}

export function LearningView({ active, memos, session, open }: {
  active: boolean; memos: readonly Memo[]; session: FlomoSession; open: (id: string) => void
}) {
  const inbox = useInbox(session, active)
  const enabled = inbox.connected || inbox.id
  const [today, setToday] = useState(() => dayOf(new Date()))
  const [tab, setTab] = useState<Tab>('今日阅读')
  const [settings, setSettings] = useState(false)
  const [selected, setSelected] = useState('')
  const [preview, setPreview] = useState(false)
  const top = useRef<HTMLDivElement>(null)
  const all = useMemo(() => active ? readings(memos) : [], [active, memos])
  useEffect(() => {
    if (!active) return
    const update = () => setToday(dayOf(new Date()))
    update()
    const timer = window.setInterval(update, 30000)
    window.addEventListener('focus', update)
    return () => { window.clearInterval(timer); window.removeEventListener('focus', update) }
  }, [active])
  if (!active) return null
  const current = all.find(r => r.day === today)
  const choice = all.find(r => r.memo.id === selected)
  function choose(id: string) {
    setSelected(id)
    top.current?.scrollIntoView({ block: 'start' })
  }
  return <div className="lr-root" ref={top}>
    <style>{learningStyles}</style>
    <div className="lr-bar">
      <div className="lr-tabs">{tabs.map(name => <button key={name} aria-pressed={tab === name}
        onClick={() => { setTab(name); setSelected(''); setPreview(false) }}>{name}</button>)}</div>
      <button className="lr-link" aria-expanded={settings} onClick={() => setSettings(!settings)}>
        {settings ? '收起设置' : '推送设置'} {enabled && !settings ? '●' : ''}</button>
    </div>
    {settings && <InboxControls session={session} inbox={inbox} />}
    {inbox.status && <div role="status" className="lr-status">{inbox.status}</div>}
    {choice && <>
      <button className="lr-link lr-back" onClick={() => setSelected('')}>← 返回{tab}</button>
      <Reader key={choice.memo.id} entry={choice} session={session} open={open} />
    </>}
    {tab === '认知书架' && <div hidden={!!choice}><Shelf all={all} choose={choose} /></div>}
    {!choice && tab === '七日回顾' && <Week entries={recentReadings(all, today)} choose={choose} />}
    {!choice && tab === '今日阅读' && (current
      ? <Reader key={current.memo.id} entry={current} session={session} open={open} />
      : <>
        <section className="lr-cover">
          <CoverArt />
          <div className="lr-meta">{today.replaceAll('-', ' / ')}　·　每日一篇</div>
          <h2>{enabled ? '今天的文章还在路上' : '每天，读懂一个陌生概念'}</h2>
          <p>{enabled ? '手机或电脑解锁后，今天的图文会自动归档到这里。' :
            '从熟悉的问题出发，去另一个学科找答案。读完后，用三道题检验自己的理解。'}</p>
          {!settings && <div className="lr-actions">
            {enabled ? <button className="fl-button fl-button-primary" disabled={inbox.busy} onClick={inbox.sync}>检查更新</button>
              : <InboxControls session={session} inbox={inbox} />}
          </div>}
        </section>
        {all[0] ? <section className="lr-panel">
          <h3>最近一期</h3><button className="lr-entry" onClick={() => choose(all[0]!.memo.id)}>
            <span>{all[0].day}　{all[0].domain}</span><strong>{all[0].title}</strong><span>阅读 →</span>
          </button></section>
          : preview ? <Reader entry={sample} open={open} /> : <section className="lr-panel lr-sample">
            <div className="lr-meta">样刊　/　运筹学</div><h3>{sample.title}</h3>
            <p>{example.lead}</p>
            <button className="lr-link" onClick={() => setPreview(true)}>阅读样刊 →</button>
          </section>}
      </>)}
  </div>
}
