import { createContext, memo, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ClipboardEvent, DragEvent, KeyboardEvent, MutableRefObject, ReactNode } from 'react'
import { useRowActions } from './useRowActions.ts'
import {
  addChild, addressOf, branchMarkdown, deleteBranches, findAddress, flattenTokens, insertSibling, moveBranches,
  nodeRef, outlineIndex, outlineItem, readNodeRef, readOutline, removeEmptyItem, selectedBranches, tokenizeInline,
  toggleOutlineTask, writeOutline, findInOutline, replaceInOutline,
} from '@flomo/core'
import type { Memo, NodeAddress, OutlineDocument, OutlineMatch, OutlineMove, OutlineRow, TagStat } from '@flomo/core'
import { OutlineAi } from './OutlineAi.tsx'
import type { AiAction } from './OutlineAi.tsx'
import type { DiaryNavigation } from './DiaryTools.tsx'
import { referencesTo } from './journal.ts'
import { appendToDay } from './diary-review.ts'
import type { Bookmark } from './diary-review.ts'
import type { EditorDrafts } from './editor-drafts.ts'
import type { OutlineFrame as Frame, OutlineStep as Snapshot } from './editor-undo.ts'
import { useEditorSuggestions } from './EditorSuggestions.tsx'
import { applyTextareaEdit, composing, handleEditorKey, handlePair } from './textarea-edit.ts'
import { createFormatTools } from './format-tools.ts'
import { diaryTagOf } from './views.ts'
import { ImageZoom } from './ImageLightbox.tsx'
import { OutlineImages } from './OutlineImages.tsx'
import { OutlineCaption, OutlineMarker, OutlineOrigin, rowLabel as label, rowStyle } from './OutlineView.tsx'
import { outlineField, readFolds } from './outline-display.ts'
import type { FoldState } from './outline-display.ts'
import { insertImageAt } from './image-attach.ts'
import { pasteLink } from './clipboard.ts'
import type { EditorImages } from './useEditorImages.tsx'
import type { MarkdownBodyProps } from './MarkdownBody.tsx'

interface Props {
  folded?: FoldState
  changeFolds?: (folds: FoldState) => void
  images: EditorImages
  readImage?: MarkdownBodyProps['readImage']
  insertion?: { current: { before: string; after: string } | null }
  writing?: boolean
  navigation?: DiaryNavigation
  onOpen?: (id: string) => void
  onLinkClick?: (name: string) => void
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

export const ExtractBranch = createContext<((text: string) => void) | null>(null)
type Action = 'left' | 'right' | 'up' | 'down'

interface OutlineActions {
  props: Props
  history: (forward: boolean) => void
  imageTarget: (el: HTMLTextAreaElement) => (snippet: string) => boolean
  hover: (element: HTMLDivElement | null) => void
  choose: (i: number, shift?: boolean) => void
  dragOver: (id: number, e: DragEvent) => void
  drop: (i: number, e: DragEvent) => void
  endDrag: () => void
  select: (id: number, menu?: boolean) => void
  toggle: (i: number) => void
  go: (i: number) => void
  jump: (id: number) => void
  replace: (i: number, row: OutlineRow, typing?: boolean, separate?: boolean) => void
  split: (i: number, from: number, to: number) => void
  paste: (i: number, text: string, from: number, to: number) => void
  keyDown: (e: KeyboardEvent<HTMLTextAreaElement>, i: number) => void
}
type Actions = MutableRefObject<OutlineActions>

/** Each item keeps browser text selection, IME and completion in its own field. */
function ItemField({ row, tags, memos, actions, edit, select, keyDown, split, paste, hits, active }: {
  row: OutlineRow
  actions: Actions
  hits?: OutlineMatch[]
  active?: OutlineMatch
  tags: Props['tags']
  memos: Props['memos']
  edit: (text: string, separate: boolean) => void
  select: () => void
  keyDown: (event: KeyboardEvent<HTMLTextAreaElement>) => void
  split: (from: number, to: number) => void
  paste: (value: string, from: number, to: number) => void
}) {
  const field = useRef<HTMLTextAreaElement>(null)
  const [focused, setFocused] = useState(false)
  const raw = row.kind === 'block'
  const display = useMemo(() => outlineField(row.text, raw), [row.text, raw])
  const preview = !focused && !hits && !!row.text
  const update = (value: string) => {
    const text = display.update(value, field.current?.selectionEnd ?? value.length)
    if (text !== row.text) edit(text, display.images.length !== outlineField(text, raw).images.length)
  }
  const copySelection = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const el = e.currentTarget
    const { selectionStart: start, selectionEnd: end } = el
    if (!display.images.some(({ at }) => at >= start && at < end)) return
    e.preventDefault()
    e.clipboardData.setData('text/plain', row.text.slice(display.toSource(start), display.toSource(end)))
    if (e.type === 'cut') {
      el.setRangeText('', start, end, 'start')
      update(el.value)
    }
  }
  const commit = (value: string, caret: number, selectionEnd?: number) => {
    if (field.current) applyTextareaEdit(field.current, { value, caret, selectionEnd }, update)
  }
  const tools = createFormatTools(() => field.current, commit)
  const suggestions = useEditorSuggestions(field, commit, tags, memos)
  const softBreak = useRef(false)
  // Several mobile keyboards send a beforeinput line break with no useful keydown.
  useLayoutEffect(() => {
    const el = field.current!
    const beforeInput = (e: InputEvent) => {
      if (e.isComposing || !e.cancelable) return
      if (e.inputType === 'historyUndo' || e.inputType === 'historyRedo') {
        e.preventDefault()
        actions.current.history(e.inputType === 'historyRedo')
        return
      }
      if (raw || !['insertLineBreak', 'insertParagraph'].includes(e.inputType)) return
      if (softBreak.current) { softBreak.current = false; return }
      e.preventDefault()
      split(display.toSource(el.selectionStart), display.toSource(el.selectionEnd))
    }
    el.addEventListener('beforeinput', beforeInput)
    return () => el.removeEventListener('beforeinput', beforeInput)
  }, [split, raw, display, actions])
  useLayoutEffect(() => {
    if (preview) return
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
  }, [row.text, preview])
  const marks = hits?.reduce<{ start: number; end: number; hit: OutlineMatch }[]>((result, hit) => {
    const start = display.toField(hit.start)
    const end = display.toField(hit.end, true)
    const previous = result.at(-1)
    if (previous && start < previous.end) {
      previous.end = Math.max(previous.end, end)
      if (active === hit) previous.hit = hit
    } else result.push({ start, end, hit })
    return result
  }, [])
  return (
    <div className="fl-outline-field" data-preview={preview}>
      {preview && <div aria-hidden="true" className="fl-outline-preview" ref={(el) => { if (el) el.inert = true }}>
        <OutlineCaption row={row} />
      </div>}
      {marks && <div className="fl-outline-snippet" aria-hidden="true">
        {marks.map(({ hit, start, end }, n) => <span key={hit.start}>
          {display.text.slice(marks[n - 1]?.end ?? 0, start)}
          <mark data-current={active === hit} data-editable={hit.editable}>{display.text.slice(start, end)}</mark>
        </span>)}
        {display.text.slice(marks.at(-1)!.end)}
      </div>}
      <textarea rows={1} ref={field} data-node={row.id} aria-label={`大纲项 ${label(row)}`}
        placeholder="写点什么…" value={display.text} spellCheck={false}
        onCompositionStart={() => actions.current.props.beginComposition()} onCompositionEnd={() => actions.current.props.endComposition()}
        onFocus={() => { setFocused(true); select() }}
        onBlur={() => { setFocused(false); suggestions.close() }}
        onSelect={raw ? undefined : suggestions.sync}
        onCopy={copySelection} onCut={copySelection}
        onDragOver={e => {
          if (!raw && e.dataTransfer.types.includes('Files')) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy' }
        }}
        onDrop={e => {
          if (raw || !e.dataTransfer.types.includes('Files')) return
          e.preventDefault()
          const el = e.currentTarget
          if (el !== document.activeElement) el.setSelectionRange(el.value.length, el.value.length)
          actions.current.props.images.drop(e.dataTransfer, actions.current.imageTarget(el))
        }}
        onPaste={(e) => {
          if (!raw && actions.current.props.images.paste(e, actions.current.imageTarget(e.currentTarget))) {
            suggestions.close()
            return
          }
          const text = e.clipboardData.getData('text/plain').replace(/\r\n?/g, '\n')
          const link = !raw && pasteLink(e.currentTarget, text)
          if (link) { e.preventDefault(); commit(link.value, link.caret); return }
          if (raw || !text.includes('\n')) return
          e.preventDefault()
          paste(text, display.toSource(e.currentTarget.selectionStart), display.toSource(e.currentTarget.selectionEnd))
        }}
        onChange={(e) => { update(e.target.value); if (!raw) suggestions.sync() }}
        onKeyDown={(e) => {
          softBreak.current = e.shiftKey && e.key === 'Enter'
          if (composing(e) || (!raw && suggestions.handleKey(e))) return
          if (!raw && handlePair(e, update)) return
          if ((e.ctrlKey || e.metaKey) && !['Enter', 'ArrowRight', 'z', 'y'].includes(e.key.length === 1 ? e.key.toLowerCase() : e.key)) {
            if (!raw) handleEditorKey(e, update, tools)
            return
          }
          keyDown(e)
        }}
      />
      {!raw && suggestions.menu}
    </div>
  )
}

const DirectoryItem = /* @__PURE__ */ memo(function DirectoryItem({ row, active, n, actions }: {
  row: OutlineRow; active: boolean; n: number; actions: Actions
}) {
  const title = label(row)
  return <button type="button" aria-current={active} title={title} onClick={() => actions.current.jump(row.id)}>
    <small>{String(n + 1).padStart(2, '0')}</small>{title}
  </button>
})

// Hover only changes a guide's color. Touch the two paths directly so pointer
// movement doesn't reconcile every visible row. Re-evaluate on commits when
// rows move, the selected node changes or a branch becomes hidden.
function useLineage(index: ReturnType<typeof outlineIndex>, current: number) {
  const mounted = useRef(new Map<number, HTMLDivElement>())
  const hovered = useRef<HTMLDivElement | null>(null)
  const highlighted = useRef(new Set<HTMLDivElement>())
  const hover = (element: HTMLDivElement | null) => {
    hovered.current = element
    const next = new Set<HTMLDivElement>()
    for (let i = element ? Number(element.dataset.index) : current; index[i]; i = index[i]!.parent) {
      const node = mounted.current.get(i)
      if (node) next.add(node)
    }
    for (const node of highlighted.current) if (!next.has(node)) delete node.dataset.lineage
    for (const node of next) if (!highlighted.current.has(node)) node.dataset.lineage = 'true'
    highlighted.current = next
  }
  useLayoutEffect(() => { hover(hovered.current?.isConnected ? hovered.current : null) })
  return { mounted, hover }
}

const OutlineItem = /* @__PURE__ */ memo(function OutlineItem({ row, i, active, indent, count, folded, tasks, done, mounted,
  picking, picked, implicit, hits, matched, menu, drop, dragging, actions, readImage, tags, memos }: {
  row: OutlineRow
  i: number
  active: boolean
  indent: number
  count: number
  folded: boolean
  tasks: number
  done: number
  mounted: MutableRefObject<Map<number, HTMLDivElement>>
  picking: boolean
  picked: boolean
  implicit: boolean
  hits?: OutlineMatch[]
  matched?: OutlineMatch
  menu: ReactNode
  drop?: OutlineMove
  dragging: MutableRefObject<number | null>
  actions: Actions
} & Pick<Props, 'readImage' | 'tags' | 'memos'>) {
  const title = label(row)
  const toggleMenu = () => actions.current.select(row.id, !menu)
  return (
    <div className="fl-outline-row" data-active={active} data-kind={row.kind}
      data-level={row.level} data-branch={count > 0} data-color={row.annotation?.color}
      data-match={matched ? 'current' : hits ? 'hit' : undefined}
      ref={node => {
        if (node) mounted.current.set(i, node)
        else mounted.current.delete(i)
      }}
      data-index={i} data-picked={picking && picked}
      onMouseEnter={e => actions.current.hover(e.currentTarget)}
      onMouseDownCapture={(e) => {
        if (e.shiftKey && e.button === 0 && !(e.target instanceof HTMLInputElement) && !(e.target as Element).closest('.fl-annotation')) {
          e.preventDefault()
          actions.current.choose(i, true)
        }
      }}
      onClickCapture={(e) => {
        if (e.shiftKey && !(e.target instanceof HTMLInputElement)) { e.preventDefault(); e.stopPropagation() }
      }}
      onContextMenu={(e) => {
        if (e.target instanceof HTMLTextAreaElement || picking) return
        e.preventDefault()
        toggleMenu()
      }}
      data-root={indent === 0} data-done={row.task === true}
      style={rowStyle(indent)}
      data-drop={drop}
      onDragOver={(e) => {
        if (dragging.current === null) return
        e.preventDefault()
        e.dataTransfer.dropEffect = 'move'
        actions.current.dragOver(row.id, e)
      }}
      onDrop={(e) => {
        if (dragging.current === null) return
        e.preventDefault()
        actions.current.drop(i, e)
      }}>
      {picking ? <input type="checkbox" aria-label={`选择${title}`} checked={picked}
        disabled={picked && implicit} onChange={() => actions.current.choose(i)} />
      : <button type="button" className="fl-outline-grip" draggable title="点击操作，拖动调整分支位置，Shift 点击多选"
        aria-label={`拖动${title}`} aria-expanded={!!menu} onClick={toggleMenu} onDragStart={(e) => {
          dragging.current = row.id
          e.dataTransfer.effectAllowed = 'move'
          e.dataTransfer.setData('application/x-flomo-outline', String(row.id))
          e.dataTransfer.setDragImage(e.currentTarget.parentElement!, 12, 12)
        }} onDragEnd={() => { dragging.current = null; actions.current.endDrag() }}>⠿</button>}
      <OutlineMarker row={row} count={count} folded={folded} toggle={() => actions.current.toggle(i)} zoom={() => actions.current.go(i)}
        check={() => actions.current.replace(i, toggleOutlineTask(row, true))} />
      <div className="fl-outline-content">
        <ItemField row={row} tags={tags} memos={memos} actions={actions} hits={hits} active={matched}
          select={() => actions.current.select(row.id)}
          split={(from, to) => actions.current.split(i, from, to)} paste={(text, from, to) => actions.current.paste(i, text, from, to)}
          edit={(text, separate) => actions.current.replace(i, { ...row, text }, true, separate)} keyDown={(event) => actions.current.keyDown(event, i)} />
        <OutlineImages row={row} readImage={readImage} edit={(text) => actions.current.replace(i, { ...row, text }, true, true)} />
        <OutlineOrigin row={row} open={id => actions.current.props.onOpen?.(id)} />
        {row.annotation?.note && <div className="fl-node-note">{row.annotation.note}</div>}
        {menu}
      </div>
      {folded ? <button type="button" className="fl-outline-count" onClick={() => actions.current.toggle(i)}>{count} 项</button>
        : count > 0 && tasks > 0 && <small>{done} / {tasks} 已完成</small>}
    </div>
  )
})

function initial(value: string, tag?: string): OutlineDocument {
  const doc = readOutline(value, tag)
  if (!doc.rows.length) doc.rows.push(outlineItem(1))
  return doc
}

interface Cursor extends NodeAddress { caret: number; zoom?: NodeAddress; scroll?: number }

export function OutlineEditor(props: Props) {
  const { drafts, slot, value, change, submit } = props
  const extract = useContext(ExtractBranch)
  const [annotation, setAnnotation] = useState<{ id: number; color: string; note: string }>()
  const diary = slot.startsWith('diary:')
  const rememberCursor = diary || slot.startsWith('memo:')
  const tag = diary ? '#' + diaryTagOf(slot.slice(6)) : undefined
  const cached = rememberCursor ? drafts?.undo.resume(slot, value) : undefined
  const previous = cached?.mode === 'outline' ? cached : undefined
  const [frame, setFrame] = useState<Frame>(() => previous?.frame ?? { value, selected: 1, doc: initial(value, tag) })
  const { doc, selected } = frame
  const { rows } = doc
  const index = useMemo(() => outlineIndex(rows), [rows])
  const seq = useRef(previous?.seq ?? rows.length)
  const container = useRef<HTMLDivElement>(null)
  const pendingFocus = useRef<{ id: number; caret?: number; end?: number } | null>(null)
  const pendingScroll = useRef<number>()
  const undo = useRef<Snapshot[]>(previous?.undo ?? [])
  const redo = useRef<Snapshot[]>(previous?.redo ?? [])
  const lastEdit = useRef({ id: -1, time: 0 })
  const [zoom, setZoom] = useState<number | null>(null)
  const [hide, setHide] = useState(false)
  const [notice, setNotice] = useState('')
  const [menu, setMenu] = useState<number | null>(null)
  const [picked, setPicked] = useState<Set<number>>(new Set())
  const [picking, setPicking] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [searching, setSearching] = useState(false)
  const [query, setQuery] = useState('')
  const [match, setMatch] = useState(0)
  const [exactCase, setExactCase] = useState(false)
  const [replacing, setReplacing] = useState(false)
  const [replacement, setReplacement] = useState('')
  const [confirmReplace, setConfirmReplace] = useState(false)
  const searchField = useRef<HTMLInputElement>(null)
  const [ai, setAi] = useState<{ action: AiAction; text: string }>()
  const [clipboard, setClipboard] = useState('')
  const day = diary ? slot.slice(6) : ''
  const resetSelection = () => {
    setMenu(null)
    setPicked(new Set())
    setPicking(false)
    setDeleting(false)
  }
  const [drop, setDrop] = useState<{ id: number; where: OutlineMove } | null>(null)
  const dragging = useRef<number | null>(null)
  const [folds, setFolds] = useState(() => {
    return readFolds(rows, props.folded ?? drafts?.preference<FoldState>('folds:' + slot, []) ?? [])
  })
  const current = rows.findIndex((r) => r.id === selected)
  const needle = query
  const matches = useMemo(() => findInOutline(rows, needle, exactCase), [rows, needle, exactCase])
  const matchIndex = matches.length ? match % matches.length : 0
  const matched = matches[matchIndex]
  const highlights = useMemo(() => {
    const found = new Map<number, OutlineMatch[]>()
    for (const hit of matches) {
      const group = found.get(hit.at)
      if (group) group.push(hit)
      else found.set(hit.at, [hit])
    }
    return found
  }, [matches])
  const editableCount = matches.filter((hit) => hit.editable).length
  useEffect(() => setConfirmReplace(false), [needle, exactCase, replacement, rows, replacing, searching])
  const { mounted, hover } = useLineage(index, current)
  const root = needle ? -1 : rows.findIndex((r) => r.id === zoom)
  const begin = root + 1
  const end = index[root]?.end ?? rows.length
  const depth = (index[root]?.depth ?? -1) + 1
  const path: number[] = []
  for (let i = root; i >= 0; i = index[i]!.parent) path.unshift(i)
  const visible: number[] = []
  const directory: number[] = []
  const hidden = (i: number) => !needle && hide && rows[i]!.task && index[i]!.tasks === index[i]!.done
  for (let i = begin; i < end; i++) {
    const row = rows[i]!
    if (hidden(i)) { i = index[i]!.end - 1; continue }
    if (index[i]!.depth === depth && row.kind !== 'block' && row.text.trim()) directory.push(i)
    visible.push(i)
    if (!needle && folds.has(row.id)) i = index[i]!.end - 1
  }
  const batch = useMemo(() => selectedBranches(rows, picking ? picked : new Set([selected])), [rows, picking, picked, selected])
  const batchIds = new Set(batch.all.map((r) => r.id))
  const batchTasks = batch.all.filter((r) => r.task !== null)
  const allDone = batchTasks.length > 0 && batchTasks.every((r) => r.task)
  const first = batch.roots[0] ?? -1
  const last = batch.roots.at(-1) ?? -1
  const here = current >= 0 && diary ? addressOf(day, rows, current) : null
  const stars = menu !== null ? drafts?.preference<Bookmark[]>('node-stars', []) ?? [] : []
  const starred = here && stars.find((b) => b.day === day && findAddress(rows, b) === current)
  const backlinks = useMemo(() => menu !== null && here
    ? referencesTo(here, rows, props.memos, drafts) : [], [menu, day, current, rows, props.memos, drafts])
  const snapshot = (): Snapshot => ({ ...frame, zoom, hide, folds })

  // Imports and templates are single undoable edits. An explicit conflict reset
  // still discards the old history, so undo cannot resurrect a discarded draft.
  useLayoutEffect(() => {
    const insertion = props.insertion?.current
    if (props.insertion) props.insertion.current = null
    if (insertion && insertion.after === value && (frame.value === insertion.before || frame.value === value)) {
      const prev = frame.value === insertion.before ? snapshot() : {
        doc: initial(insertion.before, tag), selected: 1, value: insertion.before, folds: new Set<number>(), hide: false, zoom: null,
      }
      undo.current.push(prev)
      if (undo.current.length > 80) undo.current.shift()
      redo.current = []
      lastEdit.current.id = -1
      const next = initial(value, tag)
      let keep = 0
      let added = -1
      for (const [i, row] of next.rows.entries()) {
        const old = prev.doc.rows[keep]
        if (old && old.text === row.text && old.task === row.task) {
          row.id = old.id
          keep++
        } else {
          row.id = ++seq.current
          if (added < 0) added = i
        }
      }
      const id = next.rows[Math.max(0, added)]!.id
      const expanded = new Set(prev.folds)
      const positions = outlineIndex(next.rows)
      for (let i = added; i >= 0; i = positions[i]!.parent) expanded.delete(next.rows[i]!.id)
      setFrame({ doc: next, selected: id, value })
      setFolds(expanded)
      setZoom(null)
      setHide(false)
      resetSelection()
      setQuery('')
      setSearching(false)
      setNotice('内容已插入，可撤销')
      focus(id)
      return
    }
    if (frame.value === value) return
    const fresh = initial(value, tag)
    seq.current = fresh.rows.length
    undo.current = []
    redo.current = []
    setFrame({ doc: fresh, selected: 1, value })
    setFolds(new Set())
    setZoom(null)
    setHide(false)
    resetSelection()
    setQuery('')
    setAi(undefined)
    setNotice('')
  }, [value, frame.value, tag])

  // Keep the parsed rows and id counter together. Reparsing here would assign
  // different ids after a move or deletion and break focus on the next undo.
  useLayoutEffect(() => {
    if (!rememberCursor || frame.value !== value) return
    drafts?.undo.remember(slot, { mode: 'outline', frame, seq: seq.current,
      undo: undo.current.slice(), redo: redo.current.slice() })
  }, [drafts, slot, rememberCursor, frame, value])

  const savedFolds = useRef('')
  useEffect(() => {
    if (!props.changeFolds && (!drafts || !diary)) return
    const saved: FoldState = rows.flatMap((row, i) => folds.has(row.id) && index[i]!.end > i + 1 ? [[i, row.text] as [number, string]] : [])
    const key = JSON.stringify(saved)
    if (key === savedFolds.current) return
    savedFolds.current = key
    if (props.changeFolds) props.changeFolds(saved)
    else void drafts?.savePreference('folds:' + slot, saved.length ? saved : null)
  }, [drafts, diary, slot, rows, folds, index, props.changeFolds])

  const focus = (id: number, caret?: number, end?: number) => {
    pendingFocus.current = { id, caret, end }
  }
  const focusField = (id: number, caret?: number, end?: number) => {
    const field = container.current?.querySelector<HTMLTextAreaElement>(`textarea[data-node="${id}"]`)
    if (!field) return
    field.focus({ preventScroll: true })
    const row = rows.find((r) => r.id === id)!
    const display = outlineField(row.text, row.kind === 'block')
    const p = caret === undefined ? field.value.length : display.toField(caret)
    field.setSelectionRange(p, end === undefined ? p : display.toField(end, true))
    field.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }
  useLayoutEffect(() => {
    if (!pendingFocus.current || frame.value !== value) return
    const { id, caret, end } = pendingFocus.current
    pendingFocus.current = null
    focusField(id, caret, end)
    if (pendingScroll.current !== undefined && container.current) {
      container.current.scrollTop = pendingScroll.current
      pendingScroll.current = undefined
    }
  })
  useLayoutEffect(() => {
    const cursor = rememberCursor && drafts?.preference<Cursor | null>('cursor:' + slot, null)
    if (cursor && !props.navigation?.target) {
      const at = findAddress(rows, cursor)
      if (at >= 0) {
        const zoomAt = cursor.zoom ? findAddress(rows, cursor.zoom) : -1
        if (zoomAt >= 0 && at > zoomAt && at < index[zoomAt]!.end) setZoom(rows[zoomAt]!.id)
        if (visible.includes(at) || zoomAt >= 0) {
          setFrame({ ...frame, selected: rows[at]!.id })
          pendingScroll.current = cursor.scroll
          focus(rows[at]!.id, cursor.caret)
          return
        }
      }
    }
    container.current?.querySelector('textarea')?.focus({ preventScroll: true })
  }, [])
  useEffect(() => {
    const panel = container.current
    if (!drafts || !rememberCursor || needle || !panel) return
    const remember = () => {
      const field = panel.ownerDocument.activeElement
      if (!(field instanceof HTMLTextAreaElement) || !panel.contains(field) || !field.dataset.node) return
      const at = rows.findIndex(row => row.id === Number(field.dataset.node))
      if (at < 0) return
      const row = rows[at]!
      const cursor: Cursor = { ...addressOf(day, rows, at), caret: outlineField(row.text, row.kind === 'block').toSource(field.selectionEnd),
        zoom: root >= 0 ? addressOf(day, rows, root) : undefined, scroll: panel.scrollTop }
      // The latest cursor is immediately readable. Share the same delayed
      // encrypted write and pagehide flush as ordinary draft text.
      drafts.backup('pref:cursor:' + slot, { value: JSON.stringify(cursor), base: '' })
    }
    remember()
    const events = ['select', 'selectionchange', 'scroll', 'focusin']
    for (const name of events) panel.addEventListener(name, remember, true)
    return () => { for (const name of events) panel.removeEventListener(name, remember, true) }
  }, [drafts, rememberCursor, slot, needle, rows, day, root])
  const reveal = (at: number, caret = 0, end?: number) => {
    setZoom(null)
    setHide(false)
    setQuery('')
    setSearching(false)
    resetSelection()
    const expanded = new Set(folds)
    for (let i = at; i >= 0; i = index[i]!.parent) expanded.delete(rows[i]!.id)
    setFolds(expanded)
    setFrame({ ...frame, selected: rows[at]!.id })
    focus(rows[at]!.id, caret, end)
  }
  const target = props.navigation?.target
  useLayoutEffect(() => {
    if (!target || target.day !== day || frame.value !== value) return
    const at = findAddress(rows, target)
    if (at >= 0) {
      const word = target.match
      const offset = word ? rows[at]!.text.toLocaleLowerCase().indexOf(word.toLocaleLowerCase()) : -1
      if (word && offset >= 0) reveal(at, offset, offset + word.length)
      else reveal(at)
      setNotice(word && offset < 0 ? '匹配内容在节点备注中。' : '')
    }
    else setNotice('原条目已修改或移除，已打开当天日记。')
    props.navigation?.consumed()
  }, [target, day, frame.value, value])
  useLayoutEffect(() => {
    if (matched === undefined) return
    container.current?.querySelector('mark[data-current="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [matched, needle])
  useLayoutEffect(() => { if (searching) searchField.current?.focus() }, [searching])
  const startSearch = (replace = false) => {
    const active = document.activeElement
    if (active instanceof HTMLTextAreaElement && active.dataset.node) {
      const fragment = active.value.slice(active.selectionStart, active.selectionEnd)
      if (fragment && !fragment.includes('\n')) {
        setQuery(fragment)
        const at = rows.findIndex((row) => row.id === Number(active.dataset.node))
        const row = rows[at]!
        const start = outlineField(row.text, row.kind === 'block').toSource(active.selectionStart)
        const offset = findInOutline(rows, fragment, exactCase).findIndex((m) => m.at === at && m.start === start)
        setMatch(Math.max(0, offset))
      }
    }
    setSearching(true)
    setReplacing(replace)
    setNotice('')
    searchField.current?.select()
  }
  const closeSearch = () => {
    setQuery('')
    setSearching(false)
    if (current >= 0) focus(selected)
  }
  const nextMatch = (step: number) => {
    setConfirmReplace(false)
    if (matches.length) setMatch((matchIndex + step + matches.length) % matches.length)
  }
  const replaceHits = (all: boolean) => {
    if (!matched || (!all && !matched.editable) || !editableCount) return
    if (all && !confirmReplace) { setConfirmReplace(true); return }
    const next = replaceInOutline(rows, all ? matches : [matched], replacement)
    commit(next, selected)
    pendingFocus.current = null
    container.current?.focus({ preventScroll: true })
    const remaining = findInOutline(next, needle, exactCase)
    const after = remaining.findIndex((hit) => hit.at > matched.at ||
      (hit.at === matched.at && hit.start >= matched.start + replacement.length))
    setMatch(all ? 0 : Math.max(0, after))
    setConfirmReplace(false)
    setNotice(`已替换 ${all ? editableCount : 1} 处，可撤销`)
  }
  const commit = (next: OutlineRow[], id: number, typing = false, caret?: number, separate = false) => {
    const updated = { ...doc, rows: next }
    const text = writeOutline(updated)
    const now = Date.now()
    if (!typing || separate || lastEdit.current.id !== id || now - lastEdit.current.time > 750) {
      undo.current.push(snapshot())
      if (undo.current.length > 80) undo.current.shift()
    }
    lastEdit.current = { id: typing && !separate ? id : -1, time: now }
    redo.current = []
    setFrame({ doc: updated, selected: id, value: text })
    setMenu(null)
    setDeleting(false)
    if (typing && picking) resetSelection()
    setNotice('')
    change(text)
    if (!typing) focus(id, caret)
  }
  const history = (forward: boolean) => {
    const next = (forward ? redo : undo).current.pop()
    if (!next) return
    const other = forward ? undo : redo
    other.current.push(snapshot())
    lastEdit.current.id = -1
    setZoom(next.zoom)
    setHide(next.hide)
    setFolds(next.folds)
    resetSelection()
    setNotice('')
    setQuery('')
    setFrame(next)
    change(next.value)
    focus(next.selected)
  }
  const replace = (i: number, row: OutlineRow, typing = false, separate = false) => {
    const next = rows.slice()
    next[i] = row
    commit(next, row.id, typing, undefined, separate)
  }
  // Uploads can finish after typing, reordering or deleting a branch. Resolve
  // the original row by id against the latest committed frame, never by index.
  const insertImage = useRef<(id: number, before: string, from: number, to: number, snippet: string) => boolean>()
  useLayoutEffect(() => {
    insertImage.current = (id, before, from, to, snippet) => {
      const at = rows.findIndex((row) => row.id === id)
      const row = rows[at]
      if (!row || row.kind === 'block' || frame.value !== value) return false
      const markdown = row.kind === 'list' ? snippet : snippet.replaceAll('\n', ' ')
      const edit = insertImageAt(row.text, before, from, to, markdown)
      if (!edit) return false
      const next = rows.slice()
      next[at] = { ...row, text: edit.text }
      const field = container.current?.querySelector<HTMLTextAreaElement>(`textarea[data-node="${id}"]`)
      const keepFocus = field && (field === document.activeElement || selected === id && row.text === before)
      const point = field && outlineField(row.text).toSource(field.selectionStart)
      const caret = point != null && row.text !== before && point >= from
        ? point + edit.text.length - row.text.length : edit.caret
      commit(next, keepFocus ? id : selected, false, caret)
      if (!keepFocus) pendingFocus.current = null
      return true
    }
    return () => { insertImage.current = undefined }
  })
  const imageTarget = (el: HTMLTextAreaElement) => {
    const id = Number(el.dataset.node)
    const before = rows.find((r) => r.id === id)!.text
    const display = outlineField(before)
    const from = display.toSource(el.selectionStart)
    const to = display.toSource(el.selectionEnd)
    return (snippet: string) => insertImage.current?.(id, before, from, to, snippet) ?? false
  }
  const expand = (id: number) => setFolds((prev) => {
    const next = new Set(prev)
    next.delete(id)
    return next
  })
  const toggle = (i: number) => {
    setMenu(null)
    setDeleting(false)
    const row = rows[i]!
    const next = new Set(folds)
    if (next.has(row.id)) next.delete(row.id)
    else next.add(row.id)
    setFolds(next)
    setFrame({ ...frame, selected: row.id })
  }
  const go = (i: number) => {
    resetSelection()
    setQuery('')
    setSearching(false)
    setZoom(rows[i]?.id ?? null)
    setNotice('')
    const firstChild = i < 0 || index[i]!.end > i + 1 ? rows[i + 1] : undefined
    setFrame({ ...frame, selected: firstChild?.id ?? -1 })
    if (firstChild) focus(firstChild.id, 0)
    else container.current?.focus({ preventScroll: true })
    if (container.current) container.current.scrollTop = 0
  }
  const move = (i: number, target: number, where: OutlineMove, caret?: number) => {
    const group = picking && batchIds.has(rows[i]!.id) ? picked : new Set([rows[i]!.id])
    const next = moveBranches(rows, group, target, where)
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
      if (index[j]!.parent === parent && !hidden(j)) return j
    }
    return -1
  }
  const act = (i: number, action: Action, caret?: number) => {
    if (picking) i = action === 'down' ? last : first
    if (!visible.includes(i)) return
    const parent = index[i]!.parent
    if (action === 'left') {
      if (parent > root) move(i, parent, 'after', caret)
      return
    }
    const target = neighbor(i, action === 'down' ? 1 : -1)
    if (target >= 0) move(i, target, action === 'right' ? 'inside' : action === 'up' ? 'before' : 'after', caret)
  }
  const choose = (i: number, range = false) => {
    const chosen = new Set(picked)
    if (range && current >= 0) {
      for (const n of visible) {
        if (n >= Math.min(i, current) && n <= Math.max(i, current)) chosen.add(rows[n]!.id)
      }
    } else if (chosen.has(rows[i]!.id)) chosen.delete(rows[i]!.id)
    else chosen.add(rows[i]!.id)
    setMenu(null)
    setDeleting(false)
    setPicking(true)
    setPicked(chosen)
    if (!range) setFrame({ ...frame, selected: rows[i]!.id })
  }
  const child = (i: number) => {
    const id = ++seq.current
    const next = addChild(rows, i, id)
    if (!next) return
    resetSelection()
    expand(rows[i]!.id)
    commit(next, id)
  }
  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text)
      setNotice('已复制到剪贴板')
    } catch {
      setClipboard(text)
    }
    setMenu(null)
  }
  const remove = () => {
    if (!batch.roots.length) return
    if (!deleting) { setDeleting(true); return }
    const next = deleteBranches(rows, batch.roots)
    hover(null)
    const remaining = visible.filter((i) => !batchIds.has(rows[i]!.id))
    const dest = remaining.find((i) => i >= first) ?? remaining.at(-1)
    const id = dest === undefined ? -1 : rows[dest]!.id
    resetSelection()
    if (!next.length) {
      const item = outlineItem(++seq.current)
      commit([], item.id)
      setFrame({ doc: { ...doc, rows: [item] }, selected: item.id, value: writeOutline({ ...doc, rows: [] }) })
    } else commit(next, id)
  }
  const star = () => {
    if (!drafts || !here) return
    const next = starred ? stars.filter((b) => b !== starred) : [{ ...here, title: label(rows[current]!) }, ...stars]
    void drafts.savePreference('node-stars', next).then((ok) => {
      setNotice(ok ? starred ? '已取消收藏' : '已加入跨日汇总的收藏' : '浏览器存储不可用，收藏仅本次有效')
    })
    setMenu(null)
  }
  const startAi = (action: AiAction) => {
    setAi({ action, text: branchMarkdown(batch.all) })
    setMenu(null)
  }
  const setTasks = (done: boolean) => {
    const next = rows.map((row) => batchIds.has(row.id) && row.task !== null && row.task !== done
      ? toggleOutlineTask(row, true) : row)
    const total = batchTasks.filter((r) => r.task !== done).length
    commit(next, rows[first]!.id)
    resetSelection()
    setNotice(`已将 ${total} 项任务标为${done ? '完成' : '未完成'}，可撤销`)
  }
  const appendResult = (body: string) => {
    const combined = appendToDay({ day, text: frame.value }, body)
    if (combined === null) { setNotice('请先结束正文中的代码块。'); return }
    const next = readOutline(combined, tag)
    const keep = rows.length === 1 && !rows[0]!.text && !readOutline(frame.value, tag).rows.length ? 0 : rows.length
    next.rows.forEach((row, i) => { row.id = i < keep ? rows[i]!.id : ++seq.current })
    undo.current.push(snapshot())
    redo.current = []
    lastEdit.current.id = -1
    const id = next.rows.at(keep)?.id ?? next.rows.at(-1)?.id ?? -1
    setFrame({ doc: next, selected: id, value: combined })
    change(combined)
    setAi(undefined)
    resetSelection()
    setZoom(null)
    setHide(false)
    setFolds(new Set())
    focus(id)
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
    const display = outlineField(row.text, row.kind === 'block')
    const from = display.toSource(e.currentTarget.selectionStart)
    const to = display.toSource(e.currentTarget.selectionEnd)
    const key = e.key
    if (e.metaKey || e.ctrlKey) {
      if (key === 'ArrowRight' && (e.altKey || e.shiftKey || row.kind === 'block')) return
      e.preventDefault()
      if (key === 'ArrowRight') child(i)
      else if (key === 'Enter') submit()
      else history(e.shiftKey || key.toLowerCase() === 'y')
    } else if (key === 'Escape') {
      if (root < 0 && !picking && !searching && menu === null && props.writing) return
      e.preventDefault()
      if (searching) closeSearch()
      else if (picking || menu !== null) resetSelection()
      else if (root >= 0) go(index[root]!.parent)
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
  const actions = useRowActions<OutlineActions>({
    props, history, imageTarget, hover, choose, toggle, go, replace, split, paste, keyDown,
    jump(id) { expand(id); focus(id) },
    select(id, showMenu) {
      setMenu(showMenu ? id : null)
      setDeleting(false)
      setFrame(f => f.selected === id ? f : { ...f, selected: id })
    },
    dragOver(id, event) {
      const where = placement(event)
      setDrop(previous => previous?.id === id && previous.where === where ? previous : { id, where })
    },
    drop(i, event) {
      const source = rows.findIndex(r => r.id === dragging.current)
      if (source >= 0 && source !== i) move(source, i, placement(event))
      dragging.current = null
      setDrop(null)
    },
    endDrag() { setDrop(null) },
  })
  const selection = visible.includes(current) ? rows[current] : undefined
  const maxLevel = index.slice(begin, end).reduce((n, item) => Math.max(n, item.depth - depth + 1), 1)
  const showLevels = (levels: number) => {
    const next = new Set(folds)
    for (let i = begin; i < end; i++) {
      const pos = index[i]!
      if (pos.end > i + 1 && pos.depth === depth + levels - 1) next.add(rows[i]!.id)
      else next.delete(rows[i]!.id)
    }
    setFolds(next)
  }
  const canMove = batch.siblings && first >= 0 && visible.includes(first) && visible.includes(last)
  const links = selection && selection.kind !== 'block' ? flattenTokens(tokenizeInline(selection.text))
    .filter((t) => t.type === 'link' || t.type === 'memoref') : []
  const controls = <>
    <button type="button" disabled={!canMove || index[first]!.parent <= root} onClick={() => act(current, 'left')}>← 提升</button>
    <button type="button" disabled={!canMove || neighbor(first, -1) < 0} onClick={() => act(current, 'right')}>→ 缩进</button>
    <button type="button" disabled={!canMove || neighbor(first, -1) < 0} onClick={() => act(current, 'up')}>↑ 上移</button>
    <button type="button" disabled={!canMove || neighbor(last, 1) < 0} onClick={() => act(current, 'down')}>↓ 下移</button>
  </>
  const operations = <>
    <button type="button" disabled={!batch.all.length} onClick={() => void copy(branchMarkdown(batch.all))}>复制分支</button>
    {extract && <button type="button" disabled={!batch.all.length || props.images.busy} onClick={() => {
      const text = branchMarkdown(batch.all)
      if (!window.confirm('将所选分支复制为一篇独立的大纲笔记？原分支会保留。')) return
      extract(text)
      resetSelection()
      setNotice('已复制到新大纲，可在全部笔记中查看。')
    }}>另存为新大纲</button>}
    <button type="button" disabled={!batch.all.length} onClick={() => startAi('整理大纲')}>AI 整理大纲</button>
    <button type="button" disabled={!batch.all.length} onClick={() => startAi('提取待办')}>AI 提取待办</button>
    <button type="button" className="fl-outline-delete" disabled={!batch.all.length} onClick={remove}>
      {deleting ? `确认删除 ${batch.all.length} 项` : '删除分支'}
    </button>
    {deleting && <button type="button" onClick={() => setDeleting(false)}>取消删除</button>}
  </>
  return <ImageZoom>
    <section className="fl-outline" aria-label="大纲编辑器"
      onKeyDown={(e) => {
      if (e.defaultPrevented || e.nativeEvent.isComposing) return
      if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.target === container.current || e.target instanceof HTMLButtonElement)
          && ['z', 'y'].includes(e.key.toLowerCase())) {
        e.preventDefault()
        history(e.shiftKey || e.key.toLowerCase() === 'y')
        return
      }
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && ['f', 'h'].includes(e.key.toLowerCase())) {
        e.preventDefault()
        startSearch(e.key.toLowerCase() === 'h')
      }
      if (e.key === 'Escape' && (searching || picking || menu !== null || root >= 0 || ai)) {
        e.preventDefault()
        if (ai) setAi(undefined)
        else if (searching) closeSearch()
        else if (picking || menu !== null) resetSelection()
        else go(index[root]!.parent)
      }
    }}>
      <div className="fl-outline-head">
        <nav aria-label="大纲路径">
          <button type="button" onClick={() => go(-1)}>{diary ? '整篇日记' : '整篇笔记'}</button>
          {path.map((i) => <span key={rows[i]!.id}>›<button type="button" onClick={() => go(i)}>{label(rows[i]!)}</button></span>)}
        </nav>
        <div>
          <button type="button" aria-pressed={searching} title="Ctrl / ⌘ + F"
            onClick={() => searching ? closeSearch() : startSearch()}>查找</button>
          <button type="button" aria-pressed={picking} onClick={() => {
            if (picking) resetSelection()
            else { setPicking(true); setMenu(null); setDeleting(false) }
          }}>{picking ? '退出多选' : '多选'}</button>
          <button type="button" onClick={() => setFolds(new Set())}>全部展开</button>
          <button type="button" onClick={() => showLevels(1)}>只看一级</button>
          {maxLevel > 2 && <select aria-label="折叠到指定层级" value="" onChange={e => showLevels(Number(e.target.value))}>
            <option value="" disabled>更多层级</option>
            {Array.from({ length: maxLevel - 2 }, (_, i) => <option key={i} value={i + 2}>显示到第 {i + 2} 级</option>)}
          </select>}
          <button type="button" aria-pressed={hide} onClick={() => setHide(!hide)}>隐藏已完成</button>
        </div>
      </div>
      {searching && <div className="fl-find">
        <div className="fl-day-actions">
        <input type="search" aria-label="查找大纲" placeholder="查找整篇大纲" value={query} ref={searchField}
          onChange={(e) => { setQuery(e.target.value); setMatch(0) }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); nextMatch(e.shiftKey ? -1 : 1) }
          }} />
        <small aria-live="polite">{matches.length ? matchIndex + 1 : 0} / {matches.length}</small>
        <button type="button" disabled={!matches.length} aria-label="上一个匹配" onClick={() => nextMatch(-1)}>↑</button>
        <button type="button" disabled={!matches.length} aria-label="下一个匹配" onClick={() => nextMatch(1)}>↓</button>
        <button type="button" disabled={matched === undefined} onClick={() => {
          if (matched) reveal(matched.at, matched.start, matched.end)
        }}>定位</button>
        <button type="button" title="区分大小写" aria-label="区分大小写" aria-pressed={exactCase}
          onClick={() => { setExactCase(!exactCase); setMatch(0) }}>Aa</button>
        <button type="button" aria-expanded={replacing} onClick={() => setReplacing(!replacing)}>替换</button>
        <button type="button" aria-label="关闭查找" onClick={closeSearch}>×</button>
        </div>
        {replacing && <div className="fl-day-actions">
          <input type="text" aria-label="替换为" placeholder="替换为，留空即删除匹配文字" value={replacement}
            onChange={(e) => setReplacement(e.target.value)} />
          <button type="button" disabled={!matched?.editable} onClick={() => replaceHits(false)}>替换当前</button>
          <button type="button" disabled={!editableCount} className={confirmReplace ? 'fl-day-primary' : undefined}
            onClick={() => replaceHits(true)}>{confirmReplace ? `确认替换 ${editableCount} 处` : '全部替换'}</button>
          {confirmReplace && <button type="button" onClick={() => setConfirmReplace(false)}>取消替换</button>}
          {matches.length > editableCount && <small>跳过代码、表格等受保护内容 {matches.length - editableCount} 处</small>}
          {confirmReplace && <small role="status">整篇大纲（含折叠项）中的「{needle}」将{replacement ? `改为「${replacement}」` : '被删除'}，可一次撤销。</small>}
          {notice.startsWith('已替换') && <small role="status">{notice}
            <button type="button" onClick={() => history(false)}>撤销替换</button>
          </small>}
        </div>}
      </div>}
      {ai && <OutlineAi action={ai.action} text={ai.text} close={() => setAi(undefined)} append={appendResult} />}
      {clipboard && <div className="fl-day-panel">
        请手动复制下方内容
        <textarea readOnly autoFocus value={clipboard} onFocus={(e) => e.target.select()} />
        <button type="button" onClick={() => setClipboard('')}>关闭</button>
      </div>}
      <div className="fl-outline-layout">
        {directory.length > 1 && (
          <nav className="fl-outline-toc" aria-label="大纲目录">
            <strong>{diary && root < 0 ? '当天目录' : '目录'}</strong>
            {directory.map((i, n) => {
              const row = rows[i]!
              return <DirectoryItem key={row.id} row={row} n={n} actions={actions}
                active={current >= i && current < index[i]!.end} />
            })}
          </nav>
        )}
        <div className="fl-outline-body" ref={container} tabIndex={-1} onMouseLeave={() => hover(null)}>
          {visible.map((i) => {
            const row = rows[i]!
            const info = index[i]!
            const count = info.end - i - 1
            const folded = !needle && count > 0 && folds.has(row.id)
            const showMenu = menu === row.id && current === i && !picking
            const origin = row.tail.startsWith(' @[') ? row.tail.slice(3, -1) : ''
            return <OutlineItem key={row.id} row={row} i={i} active={current === i} indent={info.depth - depth}
              count={count} folded={folded} tasks={info.tasks} done={info.done} mounted={mounted}
              picking={picking} picked={picking && batchIds.has(row.id)} implicit={picking && !picked.has(row.id)}
              hits={highlights.get(i)} matched={matched?.at === i ? matched : undefined}
              drop={drop?.id === row.id ? drop.where : undefined} dragging={dragging} actions={actions}
              readImage={props.readImage} tags={props.tags} memos={props.memos}
              menu={showMenu && <div className="fl-day-actions fl-node-menu" role="group" aria-label="节点操作">
                {row.kind === 'list' && !!row.text.trim() && <button type="button" onClick={() => {
                  setAnnotation({ id: row.id, color: row.annotation?.color ?? 'none', note: row.annotation?.note ?? '' })
                }}>标色和备注</button>}
                {annotation?.id === row.id && <div className="fl-annotation" onKeyDown={e => {
                  e.stopPropagation()
                  if (!e.nativeEvent.isComposing && e.key === 'Escape') setAnnotation(undefined)
                }}>
                  <div>{Object.entries({ none: '无色', mint: '绿色', gold: '黄色', blue: '蓝色', rose: '粉色' }).map(([key, title]) =>
                    <button key={key} type="button" data-color={key} aria-pressed={key === annotation.color}
                      onClick={() => setAnnotation({ ...annotation, color: key })}>{title}</button>)}</div>
                  <textarea rows={2} autoFocus aria-label="节点备注" placeholder="仅补充说明，留空可移除备注" value={annotation.note}
                    onChange={e => setAnnotation({ ...annotation, note: e.target.value })} />
                  <button type="button" onClick={() => {
                    const { note, color } = annotation
                    replace(i, { ...row, annotation: note.trim() || color !== 'none' ? { note: note.trim(), color } : undefined }, false, true)
                    setAnnotation(undefined)
                  }}>保存标注</button>
                  <button type="button" onClick={() => setAnnotation(undefined)}>取消标注</button>
                </div>}
                <button type="button" disabled={row.kind === 'block'} onClick={() => child(i)}>添加子项</button>
                {row.task !== null && <button type="button" onClick={() => go(i)}>聚焦这一支</button>}
                <button type="button" onClick={() => choose(i)}>多选此项</button>
                {here && <button type="button" onClick={() => void copy(nodeRef(here))}>复制节点引用</button>}
                {backlinks.length > 0 && <details className="fl-references">
                  <summary>引用此节点的日记段落 · {backlinks.length}</summary>
                  {backlinks.map(b => <button type="button" key={nodeRef(b)} disabled={props.images.busy}
                    onClick={() => props.navigation?.open(b.day, b)}>{b.day} · {b.title}</button>)}
                </details>}
                {here && drafts && <button type="button" onClick={star}>{starred ? '取消收藏' : '收藏节点'}</button>}
                {origin && <button type="button" onClick={() => replace(i, { ...row, tail: '' })}>移除来源</button>}
                {controls}
                {operations}
                <button type="button" onClick={() => { setMenu(null); setDeleting(false) }}>关闭</button>
              </div>} />
          })}
          {!visible.length && hide && end > begin && <p>已隐藏完成项。</p>}
          <button className="fl-outline-add" type="button" onClick={add}>{root >= 0 ? '＋ 添加子项' : '＋ 新增一项'}</button>
        </div>
      </div>
      <div className="fl-outline-tools">
        {picking && <span>已选 {batch.all.length} 项{!batch.siblings && ' · 移动时请选择同级分支'}</span>}
        {menu === null && controls}
        {!picking && props.images.available && <button type="button" title="添加图片，也可在大纲项中直接粘贴"
          disabled={props.images.busy || !selection || selection.kind === 'block'} onClick={() => {
            const field = container.current?.querySelector<HTMLTextAreaElement>(`textarea[data-node="${selected}"]`)
            if (field) props.images.pick(imageTarget(field))
          }}>{props.images.busy ? '图片上传中…' : '添加图片'}</button>}
        {picking && <>
          <button type="button" onClick={() => {
            setPicked(new Set(visible.map((i) => rows[i]!.id)))
            setDeleting(false)
          }}>全选分支</button>
          {picked.size > 0 && <button type="button" onClick={() => { setPicked(new Set()); setDeleting(false) }}>清空选择</button>}
          {!!batchTasks.length && <button type="button" onClick={() => setTasks(!allDone)}>
            {allDone ? '标为未完成' : '标为完成'}（{batchTasks.filter((r) => r.task === allDone).length}）
          </button>}
          {operations}
        </>}
        {!picking && <button type="button" disabled={!selection || !['list', 'text'].includes(selection.kind)} onClick={() => {
          if (selection) replace(current, toggleOutlineTask(selection))
        }}>切换待办</button>}
        <button type="button" disabled={!undo.current.length} onClick={() => history(false)}>撤销</button>
        <button type="button" disabled={!redo.current.length} onClick={() => history(true)}>重做</button>
      </div>
      {links.length > 0 && <div className="fl-day-actions fl-outline-links">
        {links.map((t, n) => t.type === 'link'
          ? <button key={n} type="button" onClick={() => props.onLinkClick?.(t.value)}>↗ {t.alias ?? t.value}</button>
          : <button key={n} type="button" onClick={() => props.onOpen?.(t.value)}>↗ {readNodeRef(t.value)?.day ?? '查看引用'}</button>)}
      </div>}
      {notice && !(replacing && searching && notice.startsWith('已替换')) && <span role="status">{notice}</span>}
    </section>
  </ImageZoom>
}
