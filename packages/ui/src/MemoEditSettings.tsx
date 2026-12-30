import { useState } from 'react'
import { DEFAULT_MEMO_EDIT_LAYOUT, MEMO_LINE_LIMITS, saveMemoEditLayout } from './memo-edit-layout.ts'
import type { MemoEditLayout } from './memo-edit-layout.ts'

export function MemoEditSettings({ layout, onChange }: {
  layout: MemoEditLayout
  onChange: (layout: MemoEditLayout) => void
}) {
  const [status, setStatus] = useState('')
  const [pending, setPending] = useState<{ key: keyof MemoEditLayout; value: string }>()
  const apply = (next: MemoEditLayout) => {
    setPending(undefined)
    onChange(next)
    setStatus(saveMemoEditLayout(next) ? '已保存到此浏览器' : '浏览器无法保存设置，本次打开期间有效。')
  }
  const field = (key: keyof MemoEditLayout, label: string) => {
    const { min, max } = MEMO_LINE_LIMITS[key]
    const invalid = pending?.key === key
    return <label className="fl-field">
      <span className="fl-field-label">{label}</span>
      <input className="fl-input" type="number" min={min} max={max} required
        value={invalid ? pending.value : layout[key]} aria-invalid={invalid}
        onChange={event => {
          const input = event.currentTarget
          if (input.validity.valid) apply({ ...layout, [key]: input.valueAsNumber })
          else setPending({ key, value: input.value })
        }}
        onBlur={() => setPending(undefined)} />
    </label>
  }
  return <section className="fl-card-lg fl-edit-settings" aria-label="笔记编辑框高度">
    <h3 className="fl-settings-title">笔记编辑框高度</h3>
    <p className="fl-review-note">
      编辑已有笔记时，编辑框随正文增高，自动换行也算一行。底部留白不会写入笔记。
    </p>
    <div className="fl-edit-settings-fields">
      {field('maxLines', '正文行数上限')}
      {field('extraLines', '底部留白行数')}
    </div>
    <div className="fl-edit-settings-footer">
      <span role="status">{pending
        ? `请输入 ${MEMO_LINE_LIMITS[pending.key].min} 到 ${MEMO_LINE_LIMITS[pending.key].max} 之间的整数`
        : `编辑框最高约 ${layout.maxLines + layout.extraLines} 行，超出后可滚动查看。 ${status || '设置自动保存在此浏览器。'}`}</span>
      <button type="button" className="fl-button fl-button-ghost"
        onClick={() => apply(DEFAULT_MEMO_EDIT_LAYOUT)}>恢复默认</button>
    </div>
  </section>
}
