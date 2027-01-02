import {
  useCallback, useDeferredValue, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore,
} from 'react'
import type { Memo } from '@flomo/core'
import { EditorDialog } from './EditorSafety.tsx'
import { MemoItem, type MemoItemProps } from './MemoItem.tsx'
import { memoModeSlot, type EditorDrafts } from './editor-drafts.ts'
import { defaultWidth, followNote, noteTitle, quickMatches, splitWidth, stepNote, type NotePath } from './note-tabs.ts'
import { TabMenu, type MenuAnchor } from './TabMenu.tsx'
import type { useNoteTabs } from './useNoteTabs.ts'

type Tabs = ReturnType<typeof useNoteTabs>
interface TabProps { notes: Tabs; active: string | null }

function NoteNavigation({ notes, active, busy }: TabProps & { busy: boolean }) {
  // Lives only as long as this unlocked tab shelf. No duplicate draft bodies or
  // positions: opening the tab uses the workspace and editor's own restoration.
  const [path, setPath] = useState<NotePath>({ ids: [], at: -1 })
  const visible = useMemo(() => new Map(notes.tabs.map(memo => [memo.id, memo])), [notes.tabs])
  useLayoutEffect(() => {
    const open = new Set(visible.keys())
    setPath(previous => followNote(previous, active, open))
  }, [active, visible])
  const { pick } = notes
  const navigate = useCallback((direction: -1 | 1) => {
    const next = stepNote(path, direction)
    const id = next.ids[next.at]
    if (next === path || !id || !visible.has(id)) return
    setPath(next)
    pick(id, false)
  }, [path, visible, pick])
  useLayoutEffect(() => {
    if (!active || busy || path.ids[path.at] !== active) return
    const keyboard = (event: KeyboardEvent) => {
      if (!event.altKey || !(event.ctrlKey || event.metaKey) || event.shiftKey ||
          event.defaultPrevented || event.repeat || event.isComposing || event.keyCode === 229 ||
          (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')) return
      if (document.querySelector('dialog[open], [aria-modal=true]')) return
      const direction = event.key === 'ArrowLeft' ? -1 : 1
      if (!path.ids[path.at + direction]) return
      event.preventDefault()
      navigate(direction)
    }
    window.addEventListener('keydown', keyboard)
    return () => window.removeEventListener('keydown', keyboard)
  }, [active, busy, path, navigate])
  if (!active) return null
  const button = (direction: -1 | 1) => {
    const back = direction === -1
    const label = back ? '后退' : '前进'
    const key = back ? 'ArrowLeft' : 'ArrowRight'
    const memo = visible.get(path.ids[path.at + direction] ?? '')
    return <button type="button" aria-label={label} disabled={!memo}
      aria-keyshortcuts={'Control+Alt+' + key + ' Meta+Alt+' + key}
      title={label + (memo ? ' · ' + noteTitle(memo) : '') + ' (Ctrl/⌘ + Alt + ' + (back ? '←' : '→') + ')'}
      onClick={() => navigate(direction)}>
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"
        strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d={back ? 'M10 3 5 8l5 5' : 'm6 3 5 5-5 5'}/>
      </svg>
    </button>
  }
  return <div className="fl-note-navigation" role="group" aria-label="笔记历史">{button(-1)}{button(1)}</div>
}

function SplitIcon() {
  return <svg width="17" height="17" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
    <rect x="2" y="3" width="16" height="14" rx="2"/><path d="M10 3v14"/>
  </svg>
}

function PinIcon() {
  return <svg width="15" height="15" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5"
    strokeLinejoin="round" strokeLinecap="round" aria-hidden="true">
    <path d="M11 2l7 7-2 1-4 4v3l-9-9h3l4-4zM7.5 12.5L3 17"/>
  </svg>
}

function insertionIndex(event: React.DragEvent<HTMLDivElement>, index: number) {
  const { left, width } = event.currentTarget.getBoundingClientRect()
  return event.clientX > left + width / 2 ? index + 1 : index
}

interface StatusProps {
  drafts: EditorDrafts
  memo: Memo
  memos: readonly Memo[]
  pending: boolean
}
function TabLabel({ drafts, memo, memos, pending }: StatusProps) {
  const slot = useMemo(() => memoModeSlot(memo, memos), [memo, memos])
  const status = useSyncExternalStore(drafts.subscribe, () => {
    const draft = drafts.get('memo:' + memo.id)
    const diary = slot.startsWith('diary:') ? drafts.get(slot) : undefined
    if ((draft && !draft.submitted && draft.value !== memo.content) ||
        (diary && !diary.submitted && diary.value !== memo.content)) return '未提交草稿'
    return draft?.submitted || diary?.submitted || pending ? '待同步' : ''
  })
  const title = noteTitle(memo)
  return <span title={status ? title + ' · ' + status : title}>
    {status && <i data-status={status} role="img" aria-label={status}/>}{title}
  </span>
}

export function TabShelf({ notes, active, drafts, pending }: TabProps & {
  drafts: EditorDrafts; pending?: readonly string[]
}) {
  const strip = useRef<HTMLDivElement>(null)
  const [menu, setMenu] = useState<MenuAnchor>()
  const dismiss = useCallback(() => setMenu(undefined), [])
  const [drag, setDrag] = useState<string>()
  const [drop, setDrop] = useState<number>()
  const hold = useRef<{ x: number; y: number; timer: ReturnType<typeof setTimeout> }>()
  const suppressTap = useRef(false)
  const cancelHold = useCallback(() => {
    clearTimeout(hold.current?.timer)
    hold.current = undefined
  }, [])
  useLayoutEffect(() => cancelHold, [cancelHold])
  const pendingIds = useMemo(() => new Set(pending), [pending])
  const current = active ?? notes.recent.find(memo => notes.tabs.includes(memo))?.id ?? notes.tabs[0]?.id
  const endDrag = () => { setDrag(undefined); setDrop(undefined) }
  useLayoutEffect(() => {
    const parent = strip.current
    const tab = parent?.querySelector<HTMLElement>('[data-active=true]')
    if (!parent || !tab) return
    const { left, right } = parent.getBoundingClientRect()
    const rect = tab.getBoundingClientRect()
    parent.scrollLeft += Math.min(0, rect.left - left) || Math.max(0, rect.right - right)
  }, [active, notes.tabs])
  const split = notes.side ? '关闭分栏' : '分栏阅读'
  return <>
    <nav className="fl-note-tabs" aria-label="已打开的笔记">
      <NoteNavigation active={active} notes={notes} busy={!!menu || !!notes.picker || !!drag} />
      <div className="fl-tab-strip" ref={strip} data-dragging={!!drag}
        onPointerDownCapture={() => { suppressTap.current = false }}
        onTouchMove={event => {
          const touch = event.touches[0]
          if (!hold.current || !touch) return
          if (Math.hypot(touch.clientX - hold.current.x, touch.clientY - hold.current.y) > 8) cancelHold()
        }}
        onScroll={cancelHold} onTouchCancel={cancelHold} onTouchEnd={cancelHold}
        onClickCapture={event => {
          if (!suppressTap.current || event.detail === 0) return
          event.preventDefault()
          event.stopPropagation()
          suppressTap.current = false
        }}>
        {notes.tabs.map((memo, index) => {
          const { id } = memo
          const pinned = index < notes.pinned.length
          const title = noteTitle(memo)
          return <div key={id} className="fl-note-tab" data-active={id === active}
            data-drop={drop === index ? 'before' : drop === notes.tabs.length && drop === index + 1 ? 'after' : undefined}
            onAuxClick={event => { if (event.button === 1) notes.close(id) }}
            onContextMenu={event => {
              event.preventDefault()
              if (suppressTap.current) return
              if (hold.current) suppressTap.current = true
              cancelHold()
              const trigger = event.currentTarget.querySelector('button')!
              const rect = trigger.getBoundingClientRect()
              setMenu({ id, trigger, x: event.clientX || rect.left, y: event.clientY || rect.bottom })
            }}
            draggable
            onDragStart={event => {
              dismiss()
              setDrag(id)
              event.dataTransfer.effectAllowed = 'move'
              event.dataTransfer.setData('application/x-flomo-tab', 'move')
            }}
            onDragEnd={endDrag}
            onDragEnter={event => {
              if (drag && pinned === notes.pinned.includes(drag)) event.preventDefault()
            }}
            onDragOver={event => {
              if (!drag || pinned !== notes.pinned.includes(drag)) return setDrop(undefined)
              event.preventDefault()
              event.dataTransfer.dropEffect = 'move'
              setDrop(insertionIndex(event, index))
              const rect = strip.current!.getBoundingClientRect()
              if (event.clientX < rect.left + 24) strip.current!.scrollLeft -= 18
              else if (event.clientX > rect.right - 24) strip.current!.scrollLeft += 18
            }}
            onDrop={event => {
              const from = notes.tabs.findIndex(tab => tab.id === drag)
              if (from < 0 || pinned !== (from < notes.pinned.length)) return
              event.preventDefault()
              const to = insertionIndex(event, index)
              notes.move(notes.tabs[from]!.id, from < to ? to - 1 : to)
              endDrag()
            }}>
            <button type="button" aria-current={id === active ? 'page' : undefined}
              onClick={() => { dismiss(); notes.pick(id, false) }}
              onTouchStart={event => {
                cancelHold()
                if (event.touches.length !== 1) return
                const { clientX: x, clientY: y } = event.touches[0]!
                const trigger = event.currentTarget
                const timer = setTimeout(() => {
                  if (!trigger.isConnected) return
                  suppressTap.current = true
                  setMenu({ id, trigger, x, y: trigger.getBoundingClientRect().bottom })
                }, 480)
                hold.current = { x, y, timer }
              }}
              onKeyDown={event => {
                if (event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return
                if (event.key === 'Delete') return notes.close(id)
                const count = notes.tabs.length
                const to = event.key === 'ArrowRight' ? (index + 1) % count : event.key === 'ArrowLeft'
                  ? (index + count - 1) % count : event.key === 'Home' ? 0 : event.key === 'End' ? count - 1 : -1
                if (to < 0) return
                event.preventDefault()
                notes.pick(notes.tabs[to]!.id, false)
                strip.current?.children[to]?.querySelector('button')?.focus({ preventScroll: true })
              }}>
              <TabLabel drafts={drafts} memo={memo} memos={notes.memos} pending={pendingIds.has(id)} />
            </button>
            {pinned ?
              <button type="button" title="取消固定标签" aria-label={'取消固定标签 ' + title}
                onClick={() => notes.pin(id)}><PinIcon/></button> :
              <button type="button" title="关闭标签" aria-label={'关闭标签 ' + title} onClick={() => notes.close(id)}>×</button>}
          </div>
        })}
      </div>
      <button type="button" onClick={notes.quick} title="快速切换笔记 (Ctrl/⌘ + O)" aria-label="快速切换笔记">＋</button>
      {active && <button type="button" onClick={notes.side ? notes.stopSplit : notes.startSplit}
        aria-label={split} title={split} aria-pressed={!!notes.side}><SplitIcon /></button>}
      <button type="button" aria-haspopup="menu" aria-expanded={!!menu} aria-label="标签菜单" title="标签菜单"
        onClick={event => {
          if (!current || menu) return dismiss()
          const rect = event.currentTarget.getBoundingClientRect()
          setMenu({ id: current, trigger: event.currentTarget, x: rect.right - 200, y: rect.bottom })
        }}>…</button>
    </nav>
    {menu && notes.tabs.some(tab => tab.id === menu.id) && <TabMenu notes={notes} anchor={menu} dismiss={dismiss}/>}
  </>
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
    {!text && !split && !notes.picker?.matches && notes.lastClosed &&
      <button type="button" className="fl-reopen" onClick={notes.reopen} title={noteTitle(notes.lastClosed)}>
        恢复最近关闭的标签 · {noteTitle(notes.lastClosed)}
      </button>}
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

export function SplitHandle({ notes }: { notes: Tabs }) {
  const start = useRef<{ x: number; width: number; share: number }>()
  const move = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!start.current || !event.currentTarget.hasPointerCapture(event.pointerId)) return
    const { share, width, x } = start.current
    const next = splitWidth(share + (event.clientX - x) * 100 / width)
    event.currentTarget.parentElement!.style.setProperty('--main-share', next + '%')
    return next
  }
  return <div className="fl-split-handle" role="separator" tabIndex={0}
    aria-label="调整主栏宽度" aria-orientation="vertical" aria-valuemin={32} aria-valuemax={68}
    aria-valuenow={notes.width} aria-valuetext={notes.width + '%'} title="拖动或用左右方向键调整分栏宽度，双击恢复默认"
    onPointerDown={event => {
      if (event.button !== 0 || start.current) return
      event.currentTarget.setPointerCapture(event.pointerId)
      start.current = { x: event.clientX, width: event.currentTarget.parentElement!.clientWidth, share: notes.width }
    }}
    onPointerMove={move}
    onPointerUp={event => {
      const next = move(event)
      if (next === undefined) return
      start.current = undefined
      notes.resize(next)
    }}
    onLostPointerCapture={event => {
      if (!start.current) return
      start.current = undefined
      event.currentTarget.parentElement?.style.setProperty('--main-share', notes.width + '%')
    }}
    onDoubleClick={() => notes.resize(defaultWidth)}
    onKeyDown={event => {
      if (event.altKey || event.ctrlKey || event.metaKey) return
      const next = event.key === 'ArrowLeft' ? notes.width - 2 : event.key === 'ArrowRight' ? notes.width + 2 :
        event.key === 'Home' ? 32 : event.key === 'End' ? 68 : event.key === 'Enter' ? defaultWidth : undefined
      if (next === undefined) return
      event.preventDefault()
      notes.resize(next)
    }} />
}

export function ReferencePanel({ notes, memo, ...props }: { notes: Tabs } & MemoItemProps) {
  // Restore the text without stealing focus from the main editor after a swap.
  const [editing, setEditing] = useState(false)
  const draft = props.drafts?.get('memo:' + memo.id)
  const preview = draft && !draft.submitted && draft.value !== memo.content
  return <aside className="fl-note-reference" data-editing={editing} data-memo-id={memo.id} aria-label="分栏阅读">
    <header>
      <strong title={noteTitle(memo)}>{preview && !editing && '草稿 · '}{noteTitle(memo)}</strong>
      {!editing && !props.readOnly && <button className="fl-button fl-button-ghost" type="button"
        aria-label="编辑分栏笔记" onClick={() => setEditing(true)}>编辑</button>}
      <button className="fl-button fl-button-ghost" type="button" onClick={() => notes.pick(memo.id, false)}>切换到主栏</button>
      <button className="fl-button fl-button-ghost" type="button" onClick={notes.stopSplit} aria-label="收起分栏">×</button>
    </header>
    <MemoItem {...props} memo={memo} reading reference resumeMemoId={undefined} reopenTab={editing}
      onTabEdit={(id, open) => {
        setEditing(open)
        notes.changeEditor(id, open)
      }}/>
  </aside>
}
