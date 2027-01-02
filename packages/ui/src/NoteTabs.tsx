import { useDeferredValue, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { Memo } from '@flomo/core'
import { EditorDialog } from './EditorSafety.tsx'
import { MarkdownBody, WikiContext } from './MarkdownBody.tsx'
import { OutlineReader } from './OutlineView.tsx'
import type { FoldState } from './outline-display.ts'
import type { MemoItemProps } from './MemoItem.tsx'
import { memoEditorMode } from './editor-drafts.ts'
import { noteTitle, quickMatches } from './note-tabs.ts'
import type { useNoteTabs } from './useNoteTabs.ts'

type Tabs = ReturnType<typeof useNoteTabs>
interface TabProps { notes: Tabs; active: string | null }

function SplitIcon() {
  return <svg width="17" height="17" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
    <rect x="2" y="3" width="16" height="14" rx="2"/><path d="M10 3v14"/>
  </svg>
}

export function TabShelf({ notes, active }: TabProps) {
  const strip = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const parent = strip.current
    const tab = parent?.querySelector<HTMLElement>('[data-active=true]')
    if (!parent || !tab) return
    const { left, right } = parent.getBoundingClientRect()
    const rect = tab.getBoundingClientRect()
    parent.scrollLeft += Math.min(0, rect.left - left) || Math.max(0, rect.right - right)
  }, [active, notes.tabs])
  const split = notes.side ? '关闭分栏' : '分栏阅读'
  return <nav className="fl-note-tabs" aria-label="已打开的笔记">
    <div className="fl-tab-strip" ref={strip}>
      {notes.tabs.map((memo, index) => {
        const { id } = memo
        const title = noteTitle(memo)
        return <div key={id} className="fl-note-tab" data-active={id === active}
          onAuxClick={event => { if (event.button === 1) notes.close(id) }}>
          <button type="button" title={title} aria-current={id === active ? 'page' : undefined}
            onClick={() => notes.pick(id, false)}
            onKeyDown={event => {
              if (event.key === 'Delete') return notes.close(id)
              const count = notes.tabs.length
              const to = event.key === 'ArrowRight' ? (index + 1) % count : event.key === 'ArrowLeft'
                ? (index + count - 1) % count : event.key === 'Home' ? 0 : event.key === 'End' ? count - 1 : -1
              if (to < 0) return
              event.preventDefault()
              notes.pick(notes.tabs[to]!.id, false)
              strip.current?.children[to]?.querySelector('button')?.focus({ preventScroll: true })
            }}>{title}</button>
          <button type="button" title="关闭标签" aria-label={'关闭标签 ' + title} onClick={() => notes.close(id)}>×</button>
        </div>
      })}
    </div>
    <button type="button" onClick={notes.quick} title="快速切换笔记 (Ctrl/⌘ + O)" aria-label="快速切换笔记">＋</button>
    {active && <button type="button" onClick={notes.side ? notes.stopSplit : notes.startSplit}
      aria-label={split} title={split} aria-pressed={!!notes.side}><SplitIcon /></button>}
  </nav>
}

export function QuickSwitcher({ notes, active }: TabProps) {
  const [text, setText] = useState('')
  const [cursor, select] = useState<number>()
  const input = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const id = useId()
  const split = notes.picker?.split ?? false
  const query = useDeferredValue(text)
  const pending = text !== query
  const matches = useMemo(() => quickMatches(notes.matches, notes.recent.map(m => m.id), query,
    split ? active ?? undefined : undefined), [notes.matches, notes.recent, query, split, active])
  // A second Ctrl/⌘+O, Enter should take you straight back to the previous note.
  const first = !query.trim() && matches[0]?.memo.id === active && matches.length > 1 ? 1 : 0
  const current = Math.min(matches.length - 1, cursor ?? first)
  useLayoutEffect(() => { input.current?.focus() }, [])
  useLayoutEffect(() => {
    const item = list.current?.children[current]
    if (item) item.scrollIntoView({ block: 'nearest' })
  }, [current, query])
  return <EditorDialog title={split ? '分栏阅读' : '快速切换笔记'} close={notes.dismiss}>
    <input ref={input} type="search" placeholder="输入笔记标题或正文" aria-label="查找笔记"
      autoComplete="off" role="combobox" aria-expanded aria-controls={id}
      aria-activedescendant={current < 0 ? undefined : id + current}
      value={text} onChange={event => { setText(event.target.value); select(undefined) }}
      onKeyDown={event => {
        if (event.nativeEvent.isComposing || event.keyCode === 229) return
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'o') event.preventDefault()
        if (!matches.length || pending) return
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault()
          select((current + (event.key === 'ArrowDown' ? 1 : -1) + matches.length) % matches.length)
        } else if (event.key === 'Enter') {
          event.preventDefault()
          notes.pick(matches[current]!.memo.id, split || event.ctrlKey || event.metaKey)
        }
      }}/>
    <p className="fl-picker-hint">{query.trim() || notes.picker?.matches ? '匹配的笔记' : '最近访问与新笔记'}
      {active && !split && <span>Ctrl/⌘ + Enter 分栏阅读</span>}</p>
    <div ref={list} id={id} className="fl-note-picker" role="listbox" aria-busy={pending} aria-label="笔记">
      {matches.map(({ memo, title }, index) =>
        <div key={memo.id} className="fl-picker-item" id={id + index} role="option" aria-selected={current === index}>
          <button type="button" disabled={pending} onClick={() => notes.pick(memo.id, split)}>
            <span>{title}</span><small>{memo.id === active ? '当前' : memo.createdAt.slice(0, 10)}</small>
          </button>
          {!split && active && memo.id !== active && <button type="button" aria-label={'分栏阅读 ' + title}
            title="分栏阅读" disabled={pending} onClick={() => notes.pick(memo.id, true)}><SplitIcon /></button>}
        </div>)}
    </div>
    {!matches.length && <p role="status">{query.trim() ? '没有匹配的笔记' : '暂无其他笔记'}</p>}
  </EditorDialog>
}

export function ReferencePanel({ notes, memo, drafts, recentMemos = [], onOpen, onLinkClick, onTagClick, readImage }: {
  notes: Tabs; memo: Memo
} & Pick<MemoItemProps, 'drafts' | 'recentMemos' | 'onOpen' | 'onLinkClick' | 'onTagClick' | 'readImage'>) {
  const [folded, changeFolds] = useState<FoldState>([])
  const draft = drafts?.get('memo:' + memo.id)
  const preview = draft && !draft.submitted && draft.value !== memo.content ? draft : undefined
  const outline = (preview?.editorMode ?? memoEditorMode(memo, recentMemos, drafts)) === 'outline'
  const props = { content: preview?.value ?? memo.content, compactCode: true, onTagClick, onLinkClick, onMemoOpen: onOpen, readImage }
  return <aside className="fl-note-reference" data-memo-id={memo.id} aria-label="分栏阅读">
    <header>
      <strong title={noteTitle(memo)}>{preview && '草稿 · '}{noteTitle(memo)}</strong>
      <button className="fl-button fl-button-ghost" type="button" onClick={() => notes.pick(memo.id, false)}>切换到主栏</button>
      <button className="fl-button fl-button-ghost" type="button" onClick={notes.stopSplit} aria-label="收起分栏">×</button>
    </header>
    <div className="fl-memo-body">
      <WikiContext.Provider value={{ memos: recentMemos, memoId: memo.id, open: onLinkClick }}>
        {outline ? <OutlineReader {...props} folded={folded} changeFolds={changeFolds}/> : <MarkdownBody {...props}/>}
      </WikiContext.Provider>
    </div>
  </aside>
}
