import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { EditorDrafts } from './editor-drafts.ts'
import { commandPreference, commandRank, commandUsage, rememberCommand, slashId, snippets, snippetPreference, templates, validSnippet, type Snippet } from './slash-commands.ts'

export interface Command {
  id?: string
  name: string
  hint?: string
  terms?: string
  run: () => void
}

const blank = { key: '', name: '', text: '' }
const commandId = (c: Command) => c.id ?? (c.hint?.startsWith('/') ? c.hint : 'action:' + c.name)

function Templates({ drafts, back, initial, selectionText, insert }: {
  drafts?: EditorDrafts; back: () => void; initial: 'library' | 'custom'; selectionText: string
  insert: (item: Snippet) => void
}) {
  const [list, setList] = useState(() => snippets(drafts))
  const [library, setLibrary] = useState(initial === 'library')
  const [at, setAt] = useState(-1)
  const [item, edit] = useState(blank)
  const [message, announce] = useState('')
  const select = (index: number) => { setAt(index); edit(list[index] ?? blank); announce('') }
  const save = async (next: Snippet[]) => {
    if (!drafts) return
    setList(next)
    select(-1)
    const ok = await drafts.savePreference(snippetPreference, next)
    announce(ok ? '已加密保存到本机' : '本次已生效，未能保存到本机。')
  }
  const duplicate = list.some((s, i) => i !== at && s.key.toLowerCase() === item.key.toLowerCase())
  if (library) return <div className="fl-snippets">
    <header><button type="button" onClick={back}>← 返回</button><strong>模板库</strong>
      {drafts && <button type="button" onClick={() => setLibrary(false)}>我的命令</button>}</header>
    <div data-library="">
      {templates.map(s => <div key={s.key}>
        <button type="button" onClick={() => { edit({ key: s.key, name: s.name, text: s.text }); setLibrary(false) }}>{s.name}
          <small>{s.summary}</small>
        </button>
        <button type="button" aria-label={'插入' + s.name} onClick={() => insert(s)}>插入</button>
      </div>)}
    </div>
    <small>点模板名称预览、调整内容，或直接插入。</small>
  </div>
  return <div className="fl-snippets">
    <header><button type="button" onClick={back}>← 返回</button><strong>{drafts ? '自定义斜杠命令' : '预览模板'}</strong>
      <button type="button" onClick={() => { select(-1); setLibrary(true) }}>模板库</button>
      {drafts && <button type="button" onClick={() => select(-1)}>新增</button>}</header>
    {drafts && !!selectionText.trim() && <button type="button" onClick={() => {
      if (selectionText.length > 4000) return announce('选区超过 4000 字，请缩小范围。')
      select(-1)
      edit({ ...blank, text: selectionText })
    }}>从选区创建命令</button>}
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
    {drafts && <><label>触发词<input value={item.key} maxLength={24} placeholder="例如 会议" onChange={e => edit({ ...item, key: e.target.value.replace(/^[\/／]/, '') })} /></label>
    <label>名称<input value={item.name} maxLength={36} placeholder="会议记录" onChange={e => edit({ ...item, name: e.target.value })} /></label></>}
    <label>插入内容<textarea rows={5} maxLength={4000} value={item.text} onChange={e => edit({ ...item, text: e.target.value })}
      placeholder={'## 会议记录\n- 结论 {光标}\n- 下一步 '} /></label>
    <small>用 {'{光标}'} 指定插入后的位置。{drafts && '保存后在空行输入 / 和触发词。同名命令优先使用自定义内容。'}</small>
    <footer>
      {at >= 0 && <button type="button" onClick={() => {
        if (window.confirm('删除这条自定义命令？')) void save(list.filter((_, i) => at !== i))
      }}>删除</button>}
      <span role="status">{duplicate ? '触发词已使用' : item.key && !validSnippet({ ...item, name: 'a', text: 'a' }) ?
        '触发词支持汉字、字母、数字、+、#、-' : at < 0 && list.length >= 40 ? '最多保存 40 条' : message}</span>
      <button type="button" disabled={!item.text.trim()} onClick={() => insert(item)}>插入</button>
      {drafts && <button type="button" className="fl-button fl-button-primary" disabled={!validSnippet(item) || duplicate || (at < 0 && list.length >= 40)}
        onClick={() => void save(at < 0 ? [...list, item] : list.map((s, i) => at === i ? item : s))}>保存命令</button>}
    </footer>
  </div>
}

export function EditorCommands({ actions, close, drafts, selectionText, insertTemplate }: {
  actions: Command[]; close: (command?: Command) => void; drafts?: EditorDrafts
  selectionText: string; insertTemplate: (text: string, caretOffset: number) => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const [editing, setEditing] = useState<'library' | 'custom'>()
  const saved = useMemo(() => editing ? [] : snippets(drafts), [editing, drafts])
  const [usage] = useState(() => commandUsage(drafts))
  const [favorites, setFavorites] = useState(usage.favorites)
  const [message, announce] = useState('')
  const id = useId()
  const templateCommand = (s: Snippet, custom: boolean): Command => ({
    id: custom ? slashId(':' + s.key) : 'template:' + s.key,
    name: custom ? s.name + '　/' + s.key : s.name,
    hint: custom ? '自定义' : '模板库',
    run: () => {
      const offset = s.text.indexOf('{光标}')
      insertTemplate(s.text.replace('{光标}', ''), offset < 0 ? s.text.length : offset)
    },
  })
  const execute = (command: Command) => {
    rememberCommand(drafts, commandId(command))
    close(command)
  }
  const toggle = (key: string) => {
    if (!drafts) return
    const next = favorites.includes(key) ? favorites.filter(k => k !== key) : [key, ...favorites]
    if (next.length > 128) return announce('最多收藏 128 条命令。')
    setFavorites(next)
    void drafts.savePreference(commandPreference, { ...usage, favorites: next })
      .then(ok => announce(ok ? '' : '本机存储不可用，收藏仅本次生效。'))
  }
  // Keep the order fixed while starring, so the next click hits the same row.
  const priority = commandRank(usage)
  const needle = query.trim().toLowerCase()
  const choices = [...actions, ...saved.map(s => templateCommand(s, true)), ...templates.map(s => templateCommand(s, false))]
    .filter(c => (c.name + ' ' + (c.terms ?? '') + ' ' + (c.hint ?? '')).toLowerCase().includes(needle))
    .sort((a, b) => priority(commandId(b)).score - priority(commandId(a)).score)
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
    if (editing) setEditing(undefined)
    else close()
  }} onClick={e => { e.stopPropagation(); if (e.target === e.currentTarget) close() }} onKeyDown={e => e.stopPropagation()}>
    {editing ? <Templates drafts={drafts} initial={editing} selectionText={selectionText}
      insert={s => close(templateCommand(s, false))} back={() => setEditing(undefined)} /> : <div>
      <header>
        <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
          <circle cx="8" cy="8" r="6"/><path d="m13 13 5 5"/>
        </svg>
        <input ref={input} value={query} role="combobox" aria-controls={id} aria-expanded="true"
          aria-label="搜索编辑命令" aria-activedescendant={choices.length ? id + active : undefined}
          placeholder="搜索命令，如「排版」「表格」" onChange={e => { setActive(0); setQuery(e.target.value) }}
          onKeyDown={e => {
            if (e.nativeEvent.isComposing || e.keyCode === 229 || !choices.length) return
            if (e.key === 'Enter') { e.preventDefault(); execute(choices[active]!) }
            if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
              e.preventDefault()
              setActive((active + choices.length + (e.key === 'ArrowDown' ? 1 : -1)) % choices.length)
            }
          }} />
        <button type="button" aria-label="关闭命令面板" onClick={() => close()}>×</button>
      </header>
      <div id={id} role="listbox" aria-label="命令列表">
        {choices.map((action, i) => {
          const key = commandId(action)
          const pinned = favorites.includes(key)
          const status = priority(key).label
          return <div key={key} data-command-row="" role="presentation">
            <button id={id + i} type="button" role="option" tabIndex={-1}
              aria-selected={active === i} onClick={() => execute(action)}>
              {action.name}<small>{[status === '★' || pinned ? '' : status, action.hint].filter(Boolean).join(' · ')}</small>
            </button>
            {drafts && <button type="button" tabIndex={active === i ? 0 : -1} aria-label={(pinned ? '取消收藏' : '收藏') + action.name}
              title={pinned ? '取消收藏' : '收藏，下次优先显示'} aria-pressed={pinned}
              onClick={() => toggle(key)}>{pinned ? '★' : '☆'}</button>}
          </div>
        })}
        {!choices.length && <p role="status">未找到匹配命令</p>}
      </div>
      <footer><small role="status">{message || '↑ ↓ 选择　Enter 执行'}</small>
        <button type="button" onClick={() => { setActive(0); setEditing('library') }}>模板库</button>
        {drafts && <button type="button" onClick={() => { setActive(0); setEditing('custom') }}>自定义斜杠命令</button>}
      </footer>
    </div>}
  </dialog>
}
