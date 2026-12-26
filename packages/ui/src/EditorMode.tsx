import { useState } from 'react'
import type { EditorDrafts } from './editor-drafts.ts'
import { emptyDiary } from './editor-drafts.ts'
import { presets, templateBook, templateIndex, withTemplate } from './outline-settings.ts'

interface Props {
  outline: boolean
  change: (enabled: boolean) => void
  busy?: boolean
  writing?: boolean
  toggleWriting?: () => void
  diary?: { drafts?: EditorDrafts; slot: string; value: string; setValue: (value: string) => void }
}

export function EditorMode({ outline, change, busy, diary, writing, toggleWriting }: Props) {
  const [book, setBook] = useState(() => templateBook(diary?.drafts))
  const [active, setActive] = useState(0)
  const text = book.bodies[active]!
  const edit = (body: string) => {
    setBook({ ...book, bodies: book.bodies.map((t, i) => i === active ? body : t) })
    setMessage('')
  }
  const [open, setOpen] = useState(false)
  const [message, setMessage] = useState('')
  const save = async () => {
    const ok = await diary?.drafts?.savePreference('diary-template', book)
    setMessage(ok ? '模板已加密保存在本机' : '浏览器存储不可用，模板仅本次有效')
  }
  const insert = () => {
    if (!diary || !text.trim() || !emptyDiary(diary.slot, diary.value)) return
    diary.setValue(withTemplate(diary.value, diary.slot, text))
    setOpen(false)
    change(true)
  }
  return (
    <div className="fl-editor-mode">
      <div className="fl-mode-switch" role="group" aria-label="编辑模式">
        <button type="button" disabled={busy} aria-pressed={!outline} onClick={() => change(false)}>Markdown</button>
        <button type="button" disabled={busy} aria-pressed={outline} onClick={() => change(true)}>
          <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
            <path d="M2 3h12M2 8h2m3 0h7M2 13h2m3 0h7" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/>
          </svg>
          大纲
        </button>
      </div>
      <div>
        {diary && !writing && <button type="button" className="fl-template-toggle" aria-expanded={open}
          onClick={() => {
            if (!open) setActive(templateIndex(book, diary.slot.slice(6)))
            setMessage('')
            setOpen(!open)
          }}>日记模板</button>}
        {toggleWriting && <button type="button" aria-pressed={writing} onClick={() => {
          setOpen(false)
          toggleWriting()
        }}>{writing ? '退出专注' : '专注写作'}</button>}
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
