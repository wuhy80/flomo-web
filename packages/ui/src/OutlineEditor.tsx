import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { DragEvent, KeyboardEvent } from 'react'
import {
  insertSibling, moveBranch, outlineIndex, outlineItem, readOutline, removeEmptyItem, toggleOutlineTask, writeOutline,
} from '@flomo/core'
import type { Memo, OutlineDocument, OutlineMove, OutlineRow, TagStat } from '@flomo/core'
import type { EditorDrafts } from './editor-drafts.ts'
import { useEditorSuggestions } from './EditorSuggestions.tsx'
import { applyTextareaEdit, composing, handleEditorKey } from './textarea-edit.ts'
import { createFormatTools } from './format-tools.ts'
import { diaryTagOf } from './views.ts'

interface Props {
  value: string
  slot: string
  drafts?: EditorDrafts
  tags: readonly TagStat[]
  memos: readonly Memo[]
  change: (text: string) => void
  submit: () => void
  beginComposition: () => void
  endComposition: () => void
}

type Action = 'left' | 'right' | 'up' | 'down'
const label = (row: OutlineRow) => row.text.trim().split('\n')[0]?.slice(0, 60) || '空白项'

/** Each item keeps browser text selection, IME and completion in its own field. */
function ItemField({ row, props, edit, select, keyDown, split, paste }: {
  row: OutlineRow
  props: Props
  edit: (text: string) => void
  select: () => void
  keyDown: (event: KeyboardEvent<HTMLTextAreaElement>) => void
  split: (from: number, to: number) => void
  paste: (value: string, from: number, to: number) => void
}) {
  const field = useRef<HTMLTextAreaElement>(null)
  const commit = (value: string, caret: number, selectionEnd?: number) => {
    if (field.current) applyTextareaEdit(field.current, { value, caret, selectionEnd }, edit)
  }
  const tools = createFormatTools(() => field.current, commit)
  const suggestions = useEditorSuggestions(field, commit, props.tags, props.memos)
  const raw = row.kind === 'block'
  const softBreak = useRef(false)
  // Several mobile keyboards send a beforeinput line break with no useful keydown.
  useLayoutEffect(() => {
    const el = field.current!
    const beforeInput = (e: InputEvent) => {
      if (raw || e.isComposing || !e.cancelable || !['insertLineBreak', 'insertParagraph'].includes(e.inputType)) return
      if (softBreak.current) { softBreak.current = false; return }
      e.preventDefault()
      split(el.selectionStart, el.selectionEnd)
    }
    el.addEventListener('beforeinput', beforeInput)
    return () => el.removeEventListener('beforeinput', beforeInput)
  }, [split, raw])
  useLayoutEffect(() => {
    const el = field.current!
    const fit = () => {
      el.style.height = 'auto'
      el.style.height = el.scrollHeight + 'px'
    }
    fit()
    let width = el.clientWidth
    const observer = new ResizeObserver(() => {
      // A width change reflows the text, even if the value stayed the same.
      if (el.clientWidth !== width) { width = el.clientWidth; fit() }
    })
    observer.observe(el.parentElement!)
    return () => observer.disconnect()
  }, [row.text])
  return (
    <div className="fl-outline-field">
      <textarea rows={1} ref={field} data-node={row.id} aria-label={`大纲项 ${label(row)}`}
        placeholder="写点什么…" value={row.text} spellCheck={false}
        onCompositionStart={props.beginComposition} onCompositionEnd={props.endComposition}
        onFocus={select} onBlur={suggestions.close}
        onSelect={raw ? undefined : suggestions.sync}
        onPaste={(e) => {
          const text = e.clipboardData.getData('text/plain').replace(/\r\n?/g, '\n')
          if (raw || !text.includes('\n')) return
          e.preventDefault()
          paste(text, e.currentTarget.selectionStart, e.currentTarget.selectionEnd)
        }}
        onChange={(e) => { edit(e.target.value); if (!raw) suggestions.sync() }}
        onKeyDown={(e) => {
          softBreak.current = e.shiftKey && e.key === 'Enter'
          if (composing(e) || (!raw && suggestions.handleKey(e))) return
          if ((e.ctrlKey || e.metaKey) && e.key !== 'Enter' && e.key.toLowerCase() !== 'z' && e.key.toLowerCase() !== 'y') {
            if (!raw) handleEditorKey(e, edit, tools)
            return
          }
          keyDown(e)
        }}
      />
      {!raw && suggestions.menu}
    </div>
  )
}

function initial(value: string, tag?: string): OutlineDocument {
  const doc = readOutline(value, tag)
  if (!doc.rows.length) doc.rows.push(outlineItem(1))
  return doc
}

interface Frame { doc: OutlineDocument; selected: number; value: string }

export function OutlineEditor(props: Props) {
  const { drafts, slot, value, change, submit } = props
  const diary = slot.startsWith('diary:')
  const tag = diary ? '#' + diaryTagOf(slot.slice(6)) : undefined
  const [frame, setFrame] = useState<Frame>(() => ({ value, selected: 1, doc: initial(value, tag) }))
  const { doc, selected } = frame
  const { rows } = doc
  const index = useMemo(() => outlineIndex(rows), [rows])
  const seq = useRef(rows.length)
  const container = useRef<HTMLDivElement>(null)
  const pendingFocus = useRef<{ id: number; caret?: number } | null>(null)
  const undo = useRef<Frame[]>([])
  const redo = useRef<Frame[]>([])
  const lastEdit = useRef({ id: -1, time: 0 })
  const [zoom, setZoom] = useState<number | null>(null)
  const [hide, setHide] = useState(false)
  const [notice, setNotice] = useState('')
  const [drop, setDrop] = useState<{ id: number; where: OutlineMove } | null>(null)
  const dragging = useRef<number | null>(null)
  const [folds, setFolds] = useState(() => {
    const saved = drafts?.preference<[number, string][]>('folds:' + slot, []) ?? []
    return new Set(saved.filter(([i, text]) => rows[i]?.text === text).map(([i]) => rows[i]!.id))
  })
  const current = rows.findIndex((r) => r.id === selected)
  const root = rows.findIndex((r) => r.id === zoom)
  const begin = root + 1
  const end = index[root]?.end ?? rows.length
  const depth = (index[root]?.depth ?? -1) + 1
  const path: number[] = []
  for (let i = root; i >= 0; i = index[i]!.parent) path.unshift(i)
  const visible: number[] = []
  const directory: number[] = []
  for (let i = begin; i < end; i++) {
    const row = rows[i]!
    if (hide && row.task) { i = index[i]!.end - 1; continue }
    if (index[i]!.depth === depth && row.kind !== 'block' && row.text.trim()) directory.push(i)
    visible.push(i)
    if (folds.has(row.id)) i = index[i]!.end - 1
  }

  // Discard stale editor state when the conflict/restore control loads another version.
  useEffect(() => {
    if (frame.value === value) return
    const fresh = initial(value, tag)
    seq.current = fresh.rows.length
    undo.current = []
    redo.current = []
    setFrame({ doc: fresh, selected: 1, value })
    setFolds(new Set())
    setZoom(null)
    setHide(false)
  }, [value, frame.value, tag])

  const savedFolds = useRef('')
  useEffect(() => {
    if (!drafts || !diary) return
    const saved = rows.flatMap((row, i) => folds.has(row.id) && index[i]!.end > i + 1 ? [[i, row.text]] : [])
    const key = JSON.stringify(saved)
    if (key === savedFolds.current) return
    savedFolds.current = key
    void drafts.savePreference('folds:' + slot, saved.length ? saved : null)
  }, [drafts, diary, slot, rows, folds, index])

  const focus = (id: number, caret?: number) => {
    pendingFocus.current = { id, caret }
  }
  const focusField = (id: number, caret?: number) => {
    const field = container.current?.querySelector<HTMLTextAreaElement>(`textarea[data-node="${id}"]`)
    if (!field) return
    field.focus({ preventScroll: true })
    const p = caret ?? field.value.length
    field.setSelectionRange(p, p)
    field.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }
  useLayoutEffect(() => {
    if (!pendingFocus.current) return
    const { id, caret } = pendingFocus.current
    pendingFocus.current = null
    focusField(id, caret)
  })
  useLayoutEffect(() => {
    container.current?.querySelector('textarea')?.focus({ preventScroll: true })
  }, [])
  const commit = (next: OutlineRow[], id: number, typing = false, caret?: number) => {
    const updated = { ...doc, rows: next }
    const text = writeOutline(updated)
    const now = Date.now()
    if (!typing || lastEdit.current.id !== id || now - lastEdit.current.time > 750) {
      undo.current.push(frame)
      if (undo.current.length > 80) undo.current.shift()
    }
    lastEdit.current = { id: typing ? id : -1, time: now }
    redo.current = []
    setFrame({ doc: updated, selected: id, value: text })
    setNotice('')
    change(text)
    if (!typing) focus(id, caret)
  }
  const history = (forward: boolean) => {
    const next = (forward ? redo : undo).current.pop()
    if (!next) return
    const other = forward ? undo : redo
    other.current.push(frame)
    lastEdit.current.id = -1
    setZoom(null)
    setHide(false)
    setFolds(new Set())
    setFrame(next)
    change(next.value)
    focus(next.selected)
  }
  const replace = (i: number, row: OutlineRow, typing = false) => {
    const next = rows.slice()
    next[i] = row
    commit(next, row.id, typing)
  }
  const expand = (id: number) => setFolds((prev) => {
    const next = new Set(prev)
    next.delete(id)
    return next
  })
  const toggle = (i: number) => {
    const row = rows[i]!
    const next = new Set(folds)
    if (next.has(row.id)) next.delete(row.id)
    else next.add(row.id)
    setFolds(next)
    setFrame({ ...frame, selected: row.id })
  }
  const go = (i: number) => {
    setZoom(rows[i]?.id ?? null)
    setNotice('')
    const child = i < 0 || index[i]!.end > i + 1 ? rows[i + 1] : undefined
    setFrame({ ...frame, selected: child?.id ?? -1 })
    if (child) focus(child.id, 0)
    else container.current?.focus({ preventScroll: true })
    if (container.current) container.current.scrollTop = 0
  }
  const move = (i: number, target: number, where: OutlineMove, caret?: number) => {
    const next = moveBranch(rows, i, target, where)
    if (!next) {
      setNotice('无法移动到这里，请选择同级位置或列表父项。')
      return
    }
    if (where === 'inside') expand(rows[target]!.id)
    commit(next, rows[i]!.id, false, caret)
  }
  const neighbor = (i: number, direction: number) => {
    const parent = index[i]?.parent
    for (let j = i + direction; j >= begin && j < end; j += direction) {
      if (index[j]!.depth < index[i]!.depth) break
      if (index[j]!.parent === parent && !(hide && rows[j]!.task)) return j
    }
    return -1
  }
  const act = (i: number, action: Action, caret?: number) => {
    if (!visible.includes(i)) return
    const parent = index[i]!.parent
    if (action === 'left') {
      if (parent > root) move(i, parent, 'after', caret)
      return
    }
    const target = neighbor(i, action === 'down' ? 1 : -1)
    if (target >= 0) move(i, target, action === 'right' ? 'inside' : action === 'up' ? 'before' : 'after', caret)
  }
  const add = () => {
    const parent = rows[root]
    const item = outlineItem(++seq.current, '', parent?.kind === 'list' || parent?.kind === 'text' ? parent.indent + '  ' : '')
    const next = rows.slice()
    if (parent?.kind === 'text') next[root] = { ...parent, kind: 'list', lead: '- ' }
    if (!parent && rows.some((r) => r.kind === 'heading')) {
      const level = rows.find((r) => r.kind === 'heading')!.level
      Object.assign(item, { kind: 'heading', level, lead: '#'.repeat(level) + ' ' })
    }
    next.splice(end, 0, item)
    commit(next, item.id)
  }
  const split = (i: number, from: number, to: number) => {
    const row = rows[i]!
    if (!row.text && index[i]!.parent > root && index[i]!.end === i + 1) {
      act(i, 'left')
      return
    }
    const id = ++seq.current
    commit(insertSibling(rows, i, id, from, to), id, false, 0)
  }
  const paste = (i: number, text: string, from: number, to: number) => {
    const row = rows[i]!
    const next = rows.slice()
    const insert = index[i]!.end
    const replaceAll = from === 0 && to === row.text.length && insert === i + 1
    const parsed = readOutline(text)
    // Pasting into the middle of a label must preserve both sides of the selection
    // and the clipboard's Markdown, even when it contains a table or code fence.
    if (!replaceAll || !parsed.rows.length || row.kind === 'heading') {
      next[i] = { ...row, text: row.text.slice(0, from) + text + row.text.slice(to) }
      commit(next, row.id, false, from + text.length)
      return
    }
    const pasted = parsed.rows.map((part) => {
      const id = ++seq.current
      if (part.kind === 'text') return { ...outlineItem(id, part.text, row.indent), blanks: part.blanks }
      return { ...part, id, indent: row.indent + part.indent }
    })
    pasted.at(-1)!.blanks.push(...row.blanks)
    next.splice(i, 1, ...pasted)
    commit(next, pasted.at(-1)!.id)
  }
  const keyDown = (e: KeyboardEvent<HTMLTextAreaElement>, i: number) => {
    const row = rows[i]!
    const { selectionStart: from, selectionEnd: to } = e.currentTarget
    const key = e.key
    if (e.metaKey || e.ctrlKey) {
      e.preventDefault()
      if (key === 'Enter') submit()
      else history(e.shiftKey || key.toLowerCase() === 'y')
    } else if (key === 'Escape') {
      e.preventDefault()
      if (root >= 0) go(index[root]!.parent)
      else e.currentTarget.blur()
    } else if (key === 'Tab') {
      e.preventDefault()
      act(i, e.shiftKey ? 'left' : 'right', from)
    } else if (e.altKey && (key === 'ArrowUp' || key === 'ArrowDown')) {
      e.preventDefault()
      act(i, key === 'ArrowUp' ? 'up' : 'down', from)
    } else if (key === 'Enter' && !e.shiftKey && row.kind !== 'block') {
      e.preventDefault()
      split(i, from, to)
    } else if (key === 'Backspace' && !row.text && index[i]!.end === i + 1 && rows.length > 1) {
      e.preventDefault()
      const previous = visible[visible.indexOf(i) - 1] ?? visible[1] ?? root
      commit(removeEmptyItem(rows, i), rows[previous]?.id ?? -1)
    } else if (!e.shiftKey && from === to && ((key === 'ArrowUp' && from === 0) ||
      (key === 'ArrowDown' && to === row.text.length))) {
      const dest = visible[visible.indexOf(i) + (key === 'ArrowUp' ? -1 : 1)]
      if (dest !== undefined) {
        e.preventDefault()
        focusField(rows[dest]!.id, key === 'ArrowUp' ? undefined : 0)
      }
    }
  }
  const placement = (event: DragEvent): OutlineMove => {
    const rect = event.currentTarget.getBoundingClientRect()
    const fraction = (event.clientY - rect.top) / rect.height
    return fraction < 0.3 ? 'before' : fraction > 0.7 ? 'after' : 'inside'
  }
  const selection = visible.includes(current) ? rows[current] : undefined
  return (
    <section className="fl-outline" aria-label="大纲编辑器" onKeyDown={(e) => {
      if (e.key === 'Escape' && !e.defaultPrevented && !e.nativeEvent.isComposing && root >= 0) go(index[root]!.parent)
    }}>
      <div className="fl-outline-head">
        <nav aria-label="大纲路径">
          <button type="button" onClick={() => go(-1)}>{diary ? '整篇日记' : '整篇笔记'}</button>
          {path.map((i) => <span key={rows[i]!.id}>›<button type="button" onClick={() => go(i)}>{label(rows[i]!)}</button></span>)}
        </nav>
        <div>
          <button type="button" onClick={() => setFolds(new Set())}>全部展开</button>
          <button type="button" onClick={() => setFolds(new Set(rows.flatMap((row, i) =>
            i >= begin && i < end && index[i]!.depth === depth && index[i]!.end > i + 1 ? [row.id] : []
          )))}>只看一级</button>
          <button type="button" aria-pressed={hide} onClick={() => setHide(!hide)}>隐藏已完成</button>
        </div>
      </div>
      <div className="fl-outline-layout">
        {directory.length > 1 && (
          <nav className="fl-outline-toc" aria-label="大纲目录">
            <strong>{diary && root < 0 ? '当天目录' : '目录'}</strong>
            {directory.map((i, n) => {
              const row = rows[i]!
              return <button type="button" key={row.id} aria-current={current >= i && current < index[i]!.end}
                title={label(row)} onClick={() => { expand(row.id); focus(row.id) }}>
                <small>{String(n + 1).padStart(2, '0')}</small>{label(row)}
              </button>
            })}
          </nav>
        )}
        <div className="fl-outline-body" ref={container} tabIndex={-1}>
          {visible.map((i) => {
            const row = rows[i]!
            const info = index[i]!
            const count = info.end - i - 1
            const folded = count > 0 && folds.has(row.id)
            const title = label(row)
            return (
              <div key={row.id} className="fl-outline-row" data-active={current === i} data-kind={row.kind}
                data-root={info.depth === depth} data-done={row.task === true}
                style={{ marginLeft: `min(${(info.depth - depth) * 22}px, 38%)` }}
                data-drop={drop?.id === row.id ? drop.where : undefined}
                onDragOver={(e) => {
                  if (dragging.current === null) return
                  e.preventDefault()
                  e.dataTransfer.dropEffect = 'move'
                  setDrop({ id: row.id, where: placement(e) })
                }}
                onDrop={(e) => {
                  if (dragging.current === null) return
                  e.preventDefault()
                  const source = rows.findIndex((r) => r.id === dragging.current)
                  if (source !== i) move(source, i, placement(e))
                  dragging.current = null
                  setDrop(null)
                }}>
                <button type="button" className="fl-outline-grip" draggable title="拖动整支，上下排序，放在中部成为子项"
                  aria-label={`拖动${title}`} onDragStart={(e) => {
                    dragging.current = row.id
                    e.dataTransfer.effectAllowed = 'move'
                    e.dataTransfer.setData('application/x-flomo-outline', String(row.id))
                    e.dataTransfer.setDragImage(e.currentTarget.parentElement!, 12, 12)
                  }} onDragEnd={() => { dragging.current = null; setDrop(null) }}>⠿</button>
                {count ? <button type="button" className="fl-outline-fold" aria-expanded={!folded}
                  aria-label={`${folded ? '展开' : '折叠'}${title}`} onClick={() => toggle(i)}>
                  <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="m4 6 4 4 4-4" /></svg>
                </button> : <span className="fl-outline-spacer" />}
                {row.kind !== 'block' && <button type="button" className="fl-outline-dot" title="聚焦这一支"
                  aria-label={`聚焦${title}`} onClick={() => go(i)}>{/^\d/.test(row.lead) ? row.lead.match(/^\d+[.)]/)?.[0] : '●'}</button>}
                {row.task !== null && <input type="checkbox" checked={row.task} aria-label={title}
                  onChange={() => replace(i, toggleOutlineTask(row, true))} />}
                <ItemField row={row} props={props} select={() => setFrame((f) => ({ ...f, selected: row.id }))}
                  split={(from, to) => split(i, from, to)} paste={(text, from, to) => paste(i, text, from, to)}
                  edit={(text) => replace(i, { ...row, text }, true)} keyDown={(event) => keyDown(event, i)} />
                {folded ? <button type="button" className="fl-outline-count" onClick={() => toggle(i)}>{count} 项</button>
                  : count > 0 && info.tasks > 0 && <small>{info.done} / {info.tasks} 已完成</small>}
              </div>
            )
          })}
          {!visible.length && hide && end > begin && <p>已隐藏完成项。</p>}
          <button className="fl-outline-add" type="button" onClick={add}>{root >= 0 ? '＋ 添加子项' : '＋ 新增一项'}</button>
        </div>
      </div>
      <div className="fl-outline-tools">
        <button type="button" disabled={!selection || index[current]!.parent <= root} onClick={() => act(current, 'left')}>← 提升</button>
        <button type="button" disabled={!selection || neighbor(current, -1) < 0} onClick={() => act(current, 'right')}>→ 缩进</button>
        <button type="button" disabled={!selection || neighbor(current, -1) < 0} onClick={() => act(current, 'up')}>↑ 上移</button>
        <button type="button" disabled={!selection || neighbor(current, 1) < 0} onClick={() => act(current, 'down')}>↓ 下移</button>
        <button type="button" disabled={!selection || !['list', 'text'].includes(selection.kind)} onClick={() => {
          if (selection) replace(current, toggleOutlineTask(selection))
        }}>切换待办</button>
        <button type="button" disabled={!undo.current.length} onClick={() => history(false)}>撤销</button>
        <button type="button" disabled={!redo.current.length} onClick={() => history(true)}>重做</button>
      </div>
      {notice && <span role="status">{notice}</span>}
    </section>
  )
}
