import { useId, useLayoutEffect, useRef, useState } from 'react'
import type { EditorDrafts } from './editor-drafts.ts'
import { snippets, snippetPreference, validSnippet, type Snippet } from './slash-commands.ts'

export interface Command {
  name: string
  hint?: string
  terms?: string
  run: () => void
}

const blank = { key: '', name: '', text: '' }

function Templates({ drafts, back }: { drafts: EditorDrafts; back: () => void }) {
  const [list, setList] = useState(() => snippets(drafts))
  const [at, setAt] = useState(-1)
  const [item, edit] = useState(blank)
  const [message, announce] = useState('')
  const select = (index: number) => { setAt(index); edit(list[index] ?? blank); announce('') }
  const save = async (next: Snippet[]) => {
    setList(next)
    select(-1)
    const ok = await drafts.savePreference(snippetPreference, next)
    announce(ok ? '已加密保存到本机' : '本次已生效，未能保存到本机。')
  }
  const duplicate = list.some((s, i) => i !== at && s.key.toLowerCase() === item.key.toLowerCase())
  return <div className="fl-snippets">
    <header><button type="button" onClick={back}>← 返回</button><strong>自定义斜杠命令</strong>
      <button type="button" onClick={() => select(-1)}>新增</button></header>
    {list.length > 0 && <div className="fl-snippet-list">
      {list.map((s, i) => <div key={s.key}>
        <button type="button" aria-pressed={i === at} onClick={() => select(i)}>/{s.key}　{s.name}</button>
        <button type="button" aria-label={'上移' + s.name} disabled={!i} onClick={() => {
          const next = list.slice()
          next.splice(i - 1, 0, ...next.splice(i, 1))
          void save(next)
        }}>↑</button>
      </div>)}
    </div>}
    <label>触发词<input value={item.key} maxLength={24} placeholder="例如 会议" onChange={e => edit({ ...item, key: e.target.value.replace(/^[\/／]/, '') })} /></label>
    <label>名称<input value={item.name} maxLength={36} placeholder="会议记录" onChange={e => edit({ ...item, name: e.target.value })} /></label>
    <label>插入内容<textarea rows={5} maxLength={4000} value={item.text} onChange={e => edit({ ...item, text: e.target.value })}
      placeholder={'## 会议记录\n- 结论 {光标}\n- 下一步 '} /></label>
    <small>在空行输入 / 和触发词。用 {'{光标}'} 指定插入后的位置。同名命令优先使用自定义内容。</small>
    <footer>
      {at >= 0 && <button type="button" onClick={() => {
        if (window.confirm('删除这条自定义命令？')) void save(list.filter((_, i) => at !== i))
      }}>删除</button>}
      <span role="status">{duplicate ? '触发词已使用' : item.key && !validSnippet({ ...item, name: 'a', text: 'a' }) ?
        '触发词支持汉字、字母、数字、+、#、-' : at < 0 && list.length >= 40 ? '最多保存 40 条' : message}</span>
      <button type="button" className="fl-button fl-button-primary" disabled={!validSnippet(item) || duplicate || (at < 0 && list.length >= 40)}
        onClick={() => void save(at < 0 ? [...list, item] : list.map((s, i) => at === i ? item : s))}>保存命令</button>
    </footer>
  </div>
}

export function EditorCommands({ actions, close, drafts }: {
  actions: Command[]; close: (command?: Command) => void; drafts?: EditorDrafts
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const [editing, setEditing] = useState(false)
  const id = useId()
  const choices = actions.filter(c => (c.name + ' ' + (c.terms ?? '') + ' ' + (c.hint ?? '')).toLowerCase().includes(query.trim().toLowerCase()))
  useLayoutEffect(() => {
    const el = dialog.current!
    el.showModal()
    return () => el.close()
  }, [])
  useLayoutEffect(() => { if (!editing) input.current?.focus() }, [editing])
  useLayoutEffect(() => {
    dialog.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' })
  }, [active, query])
  return <dialog className="fl-command-panel" ref={dialog} aria-label="编辑命令" onCancel={event => {
    event.preventDefault()
    if (editing) setEditing(false)
    else close()
  }} onClick={e => { e.stopPropagation(); if (e.target === e.currentTarget) close() }} onKeyDown={e => e.stopPropagation()}>
    {editing && drafts ? <Templates drafts={drafts} back={() => setEditing(false)} /> : <div>
      <header>
        <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
          <circle cx="8" cy="8" r="6"/><path d="m13 13 5 5"/>
        </svg>
        <input ref={input} value={query} role="combobox" aria-controls={id} aria-expanded="true"
          aria-label="搜索编辑命令" aria-activedescendant={choices.length ? id + active : undefined}
          placeholder="搜索命令，如「排版」「表格」" onChange={e => { setActive(0); setQuery(e.target.value) }}
          onKeyDown={e => {
            if (e.nativeEvent.isComposing || e.keyCode === 229 || !choices.length) return
            if (e.key === 'Enter') { e.preventDefault(); close(choices[active]) }
            if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
              e.preventDefault()
              setActive((active + choices.length + (e.key === 'ArrowDown' ? 1 : -1)) % choices.length)
            }
          }} />
        <button type="button" aria-label="关闭命令面板" onClick={() => close()}>×</button>
      </header>
      <div id={id} role="listbox" aria-label="命令列表">
        {choices.map((action, i) => <button key={action.name} id={id + i} type="button" role="option" tabIndex={-1}
          aria-selected={active === i} onClick={() => close(action)}>
          {action.name}<small>{action.hint}</small>
        </button>)}
        {!choices.length && <p role="status">未找到匹配命令</p>}
      </div>
      <footer><small>↑ ↓ 选择　Enter 执行</small>
        {drafts && <button type="button" onClick={() => setEditing(true)}>自定义斜杠命令</button>}
      </footer>
    </div>}
  </dialog>
}
