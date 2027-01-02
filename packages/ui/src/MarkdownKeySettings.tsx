import { useRef, useState } from 'react'
import type { EditorDrafts } from './editor-drafts.ts'
import { autoSaveMemo } from './memo-autosave.ts'
import { defaultKeys, formatActions, formatKey, markdownKeys, preferenceKey } from './markdown-keys.ts'
import type { FormatName, KeyMap } from './markdown-keys.ts'
import { defaultTools, toolbarLabels, toolbarOrder, toolbarPreference, type ToolbarTool } from './toolbar.ts'

function ToolbarSettings({ drafts }: { drafts: EditorDrafts }) {
  const [order, setOrder] = useState(() => toolbarOrder(drafts.preference(toolbarPreference, defaultTools)))
  const [status, setStatus] = useState('')
  const revision = useRef(0)
  const save = async (next: ToolbarTool[]) => {
    const id = ++revision.current
    setOrder(next)
    setStatus('正在保存…')
    const ok = await drafts.savePreference(toolbarPreference, next)
    if (id === revision.current) setStatus(ok ? '工具顺序已存本机' : '仅本次生效，无法保存到本机')
  }
  const move = (index: number, to: number) => {
    const next = order.slice()
    next.splice(to, 0, ...next.splice(index, 1))
    void save(next)
  }
  return <details className="fl-tool-order">
    <summary>手机工具栏顺序</summary>
    <p className="fl-review-note">排在前面的工具优先显示，放不下的可在「更多工具」中找到。</p>
    <ol>{order.map((id, index) => <li key={id}>
      <span><small>{index + 1}</small>{toolbarLabels[id]}</span>
      <button type="button" className="fl-button fl-button-ghost" aria-label={'置顶' + toolbarLabels[id]}
        disabled={!index} onClick={() => move(index, 0)}>置顶</button>
      <button type="button" className="fl-button fl-button-ghost" aria-label={'上移' + toolbarLabels[id]}
        disabled={!index} onClick={() => move(index, index - 1)}>↑</button>
      <button type="button" className="fl-button fl-button-ghost" aria-label={'下移' + toolbarLabels[id]}
        disabled={index === order.length - 1} onClick={() => move(index, index + 1)}>↓</button>
    </li>)}</ol>
    <footer><button type="button" className="fl-button" onClick={() => void save(defaultTools)}>恢复默认顺序</button>
      <span aria-live="polite">{status}</span></footer>
  </details>
}

export function MarkdownKeySettings({ drafts }: { drafts: EditorDrafts }) {
  const [keys, setKeys] = useState(() => markdownKeys(drafts))
  const [clean, setClean] = useState(() => drafts.preference<boolean>('clean-paste', false))
  const [direct, setDirect] = useState(() => drafts.preference<boolean>('direct-edit', true))
  const [automatic, setAutomatic] = useState(() => drafts.preference<boolean>(autoSaveMemo, true) !== false)
  const [editing, setEditing] = useState<FormatName>()
  const [message, setMessage] = useState('')
  const revision = useRef(0)
  const save = async (next: KeyMap) => {
    const id = ++revision.current
    setEditing(undefined)
    setKeys(next)
    const saved = await drafts.savePreference(preferenceKey, next)
    if (revision.current === id) setMessage(saved ? '已保存到本机' : '本次已生效，未能写入本机。')
  }
  return <section className="fl-card-lg fl-key-settings" aria-label="Markdown 快捷键">
    <header>
      <h3 className="fl-settings-title">Markdown 快捷键</h3>
      <button className="fl-button fl-button-ghost" type="button" onClick={() => void save(defaultKeys)}>恢复默认快捷键</button>
    </header>
    <label className="fl-direct-setting">
      <input type="checkbox" checked={direct} onChange={event => {
        const enabled = event.target.checked
        setDirect(enabled)
        void drafts.savePreference('direct-edit', enabled).then(ok => setMessage(ok ? '已保存到本机' : '仅本次生效'))
      }} />
      单击 Markdown 卡片正文直接编辑
    </label>
    <label className="fl-direct-setting">
      <input type="checkbox" checked={automatic} onChange={event => {
        const enabled = event.target.checked
        setAutomatic(enabled)
        void drafts.savePreference(autoSaveMemo, enabled).then(ok => setMessage(ok ? '已保存到本机' : '仅本次生效'))
      }} />
      编辑已有笔记时，停笔 2 秒自动保存到本机
    </label>
    <p className="fl-review-note">自动保存后，停笔约 15 秒合并上传。按 Ctrl / ⌘ + S 可立即同步。</p>
    <label className="fl-direct-setting">
      <input type="checkbox" checked={clean} onChange={event => {
        const enabled = event.target.checked
        setClean(enabled)
        void drafts.savePreference('clean-paste', enabled).then(ok => setMessage(ok ? '已保存到本机' : '仅本次生效'))
      }} />
      粘贴文字时清理跟踪参数和零宽空格
    </label>
    <ToolbarSettings drafts={drafts} />
    <p className="fl-review-note">点选键位，再按 Ctrl 或 ⌘ 加字母，可搭配 Shift。按退格键清除，Esc 取消。仅在本机生效。</p>
    <div className="fl-key-grid">
      {formatActions.map(([id, label]) => <div key={id}>
        <span>{label}</span>
        <button type="button" aria-label={'设置' + label + '快捷键'} aria-pressed={editing === id}
          onClick={e => {
            e.currentTarget.focus()
            setEditing(editing === id ? undefined : id)
            setMessage('')
          }}
          onBlur={() => setEditing(undefined)}
          onKeyDown={event => {
            if (editing !== id || event.key === 'Tab') return
            event.stopPropagation()
            if (event.nativeEvent.isComposing || event.keyCode === 229) return
            event.preventDefault()
            if (event.repeat || ['Control', 'Shift', 'Meta', 'Alt'].includes(event.key)) return
            if (event.key === 'Escape') { setEditing(undefined); setMessage(''); return }
            const key = formatKey(event)
            if (!key && event.key !== 'Backspace') {
              setMessage('请换一个组合，保留系统和常用编辑快捷键。')
              return
            }
            const conflict = key && formatActions.find(a => a[0] !== id && keys[a[0]] === key)
            if (conflict) { setMessage('已用于「' + conflict[1] + '」，请先清除原来的键位。'); return }
            void save({ ...keys, [id]: key })
          }}>
          {editing === id ? '请按组合键' : keys[id] ? 'Ctrl/⌘+' + keys[id] : '未设置'}
        </button>
      </div>)}
    </div>
    <div role="status">{message}</div>
  </section>
}
