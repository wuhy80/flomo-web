import { useState } from 'react'
import type { ReactNode } from 'react'
import type { EditorDrafts, EditorModeName } from './editor-drafts.ts'
import { emptyDiary } from './editor-drafts.ts'
import type { HistoryProps } from './History.tsx'
import { presets, templateBook, templateIndex, withTemplate } from './outline-settings.ts'
import { deferredView } from './deferredView.tsx'

/** Consulted rarely, and it brings the diff engine along. */
const History = deferredView(() => import('./History.tsx'), (module) => module.History, '版本历史')

interface Props {
  history?: HistoryProps
  outline: boolean
  choose?: (mode: EditorModeName) => void
  children?: ReactNode
  busy?: boolean
  writing?: boolean
  toggleWriting?: () => void
  diary?: { drafts?: EditorDrafts; slot: string; value: string; setValue: (value: string) => void }
}

export function ModeIcon({ outline }: { outline: boolean }) {
  const title = outline ? '大纲' : 'Markdown'
  return <span className="fl-mode-icon" role="img" aria-label={title} title={title} data-outline={outline}>
    <svg viewBox="0 0 20 18" width="18" height="16" aria-hidden="true" fill="none" stroke="currentColor"
      strokeWidth="1.55" strokeLinecap="round" strokeLinejoin="round">
      {outline ? <path d="M3 3h14M3 7v7h3M3 8h3m3 0h8M9 14h8" /> : <>
        <rect x="1" y="2.5" width="18" height="13" rx="2.5"/>
        <path d="M4 12V6l2.6 3.6L9 6v6m5-6v6m-2-2 2 2 2-2"/>
      </>}
    </svg>
  </span>
}

export function ModeChoices({ choose, outline, busy }: Pick<Props, 'choose' | 'outline' | 'busy'>) {
  return <div className="fl-mode-switch" role="group" aria-label="新建笔记类型" title="开始写作后，笔记类型将固定">
    {(['markdown', 'outline'] as const).map((mode) => (
      <button key={mode} type="button" disabled={busy} aria-pressed={outline === (mode === 'outline')}
        aria-label={mode === 'outline' ? '大纲' : 'Markdown'} onClick={() => choose?.(mode)}>
        <ModeIcon outline={mode === 'outline'} />{mode === 'outline' ? '大纲' : 'Markdown'}
      </button>
    ))}
  </div>
}

export function EditorMode({ outline, choose, busy, diary, writing, toggleWriting, children, history }: Props) {
  const [book, setBook] = useState(() => templateBook(diary?.drafts))
  const [active, setActive] = useState(0)
  const text = book.bodies[active]!
  const edit = (body: string) => {
    setBook({ ...book, bodies: book.bodies.map((t, i) => i === active ? body : t) })
    setMessage('')
  }
  const [open, setOpen] = useState(false)
  const [more, expand] = useState(false)
  const [message, setMessage] = useState('')
  const save = async () => {
    const ok = await diary?.drafts?.savePreference('diary-template', book)
    setMessage(ok ? '模板已加密保存在本机' : '浏览器存储不可用，模板仅本次有效')
  }
  const insert = () => {
    if (!diary || !text.trim() || !emptyDiary(diary.slot, diary.value)) return
    diary.setValue(withTemplate(diary.value, diary.slot, text))
    setOpen(false)
  }
  return (
    <div className="fl-editor-mode">
      {choose ? <ModeChoices choose={choose} outline={outline} busy={busy} /> : <ModeIcon outline={outline} />}
      <div className="fl-editor-actions" data-expanded={outline || more} onKeyDown={e => {
        if (more && e.key === 'Escape' && !e.nativeEvent.isComposing && !e.defaultPrevented) {
          e.preventDefault()
          expand(false)
        }
      }}>
        {children}
        {history && !writing && <History {...history} busy={busy} />}
        {diary && !writing && <button type="button" className="fl-template-toggle" aria-expanded={open}
          onClick={() => {
            if (!open) setActive(templateIndex(book, diary.slot.slice(6)))
            setMessage('')
            setOpen(!open)
          }}>日记模板</button>}
        {toggleWriting && <button className="fl-writing-toggle" type="button" aria-pressed={writing} onClick={() => {
          setOpen(false)
          expand(false)
          toggleWriting()
        }}>{writing ? '退出专注' : '专注写作'}</button>}
        {!outline && <button type="button" className="fl-edit-more" aria-label="更多编辑选项"
          aria-expanded={more} onClick={() => expand(!more)} title={more ? '收起编辑选项' : '展开编辑选项'}>
          {more ? '收起' : '•••'}
        </button>}
      </div>
      {diary && open && (
        <section className="fl-template" aria-label="日记模板">
          <div className="fl-day-actions">
            {presets.map(([name], i) => <button key={name} type="button" aria-pressed={active === i}
              onClick={() => { setActive(i); setMessage('') }}>{name}</button>)}
          </div>
          <div>每行一个主题，用「- 」开头，子项前加两个空格。日期标签会自动添加。</div>
          <textarea aria-label="自定义日记模板" value={text} rows={6} onChange={(e) => edit(e.target.value)} />
          {diary.drafts && <label>
            <input type="checkbox" checked={book.automatic} onChange={(e) => {
              setBook({ ...book, automatic: e.target.checked }); setMessage('')
            }} /> 从侧栏新建日记时自动套用
          </label>}
          {diary.drafts && book.automatic && <div className="fl-day-actions">
            {[-1, 1, 2, 3, 4, 5, 6, 0].map((d) => <label key={d}>{d < 0 ? '默认' : '周' + '日一二三四五六'[d]}
              <select value={d < 0 ? book.primary : book.schedule[d]} onChange={(e) => {
                const chosen = Number(e.target.value)
                setBook(d < 0 ? { ...book, primary: chosen }
                  : { ...book, schedule: book.schedule.map((n, i) => d === i ? chosen : n) })
                setMessage('')
              }}>
                {d >= 0 && <option value={-1}>跟随默认</option>}
                {presets.map(([name], i) => <option key={name} value={i}>{name}</option>)}
              </select></label>)}
          </div>}
          <div className="fl-template-actions">
            <button type="button" onClick={() => edit(presets[active]![1])}>恢复默认</button>
            {diary.drafts && <button type="button" disabled={book.bodies.some((t) => !t.trim())} onClick={() => void save()}>保存模板</button>}
            <button type="button" disabled={!text.trim() || !emptyDiary(diary.slot, diary.value) || busy}
              onClick={insert}>插入本篇</button>
          </div>
          {!emptyDiary(diary.slot, diary.value) && <span>本篇已有正文，模板只可插入空白日记。</span>}
          {message && <div role="status">{message}</div>}
        </section>
      )}
    </div>
  )
}
