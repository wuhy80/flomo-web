import { useState } from 'react'
import type { EditorDrafts } from './editor-drafts.ts'
import { emptyDiary } from './editor-drafts.ts'
import { DEFAULT_TEMPLATE, diaryTemplate, withTemplate } from './outline-settings.ts'

interface Props {
  outline: boolean
  change: (enabled: boolean) => void
  busy?: boolean
  diary?: { drafts?: EditorDrafts; slot: string; value: string; setValue: (value: string) => void }
}

export function EditorMode({ outline, change, busy, diary }: Props) {
  const [template, setTemplate] = useState(() => diaryTemplate(diary?.drafts))
  const [open, setOpen] = useState(false)
  const [message, setMessage] = useState('')
  const save = async () => {
    const ok = await diary?.drafts?.savePreference('diary-template', template)
    setMessage(ok ? '模板已加密保存在本机' : '浏览器存储不可用，模板仅本次有效')
  }
  const insert = () => {
    if (!diary || !template.text.trim() || !emptyDiary(diary.slot, diary.value)) return
    diary.setValue(withTemplate(diary.value, diary.slot, template.text))
    setOpen(false)
    change(true)
  }
  return (
    <div className="fl-editor-mode">
      <div className="fl-mode-switch" role="group" aria-label="编辑模式">
        <button type="button" aria-pressed={!outline} onClick={() => change(false)}>Markdown</button>
        <button type="button" disabled={busy} aria-pressed={outline} onClick={() => change(true)}>
          <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
            <path d="M2 3h12M2 8h2m3 0h7M2 13h2m3 0h7" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/>
          </svg>
          大纲
        </button>
      </div>
      {diary && <button type="button" className="fl-template-toggle" aria-expanded={open}
        onClick={() => { setTemplate(diaryTemplate(diary.drafts)); setMessage(''); setOpen(!open) }}>日记模板</button>}
      {diary && open && (
        <section className="fl-template" aria-label="日记模板">
          <div>每行一个主题，用「- 」开头，子项前加两个空格。日期标签会自动添加。</div>
          <textarea aria-label="自定义日记模板" value={template.text} rows={6}
            onChange={(e) => { setTemplate({ ...template, text: e.target.value }); setMessage('') }} />
          {diary.drafts && <label>
            <input type="checkbox" checked={template.automatic} onChange={(e) => {
              setTemplate({ ...template, automatic: e.target.checked }); setMessage('')
            }} /> 从侧栏新建日记时自动套用
          </label>}
          <div className="fl-template-actions">
            <button type="button" onClick={() => { setTemplate({ text: DEFAULT_TEMPLATE, automatic: false }); setMessage('') }}>恢复默认</button>
            {diary.drafts && <button type="button" disabled={!template.text.trim()} onClick={() => void save()}>保存模板</button>}
            <button type="button" disabled={!template.text.trim() || !emptyDiary(diary.slot, diary.value) || busy}
              onClick={insert}>插入本篇</button>
          </div>
          {!emptyDiary(diary.slot, diary.value) && <span>本篇已有正文，模板只可插入空白日记。</span>}
          {message && <div role="status">{message}</div>}
        </section>
      )}
    </div>
  )
}
