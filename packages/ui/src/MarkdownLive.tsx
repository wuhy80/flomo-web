import { memo, useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { MouseEvent, ReactNode, RefObject } from 'react'
import { liveFootnotes } from './footnotes.ts'
import { HeadingContext, LiveNotes, MarkdownBody, renderTokens } from './MarkdownBody.tsx'
import type { MarkdownBodyProps } from './MarkdownBody.tsx'
import { imageRowKeys, inlineOffset, liveCaret, liveInline, liveRange, quoteCaret, shortItem } from './markdown-live.ts'
import { changeBlock, sectionEnd, tableCell, shiftSection } from './markdown-document.ts'
import { liveFindRows, type LiveMatches } from './live-find.ts'
import { useLiveHighlights } from './useLiveHighlights.ts'
import { focusBlock } from './focus-block.ts'
import type { LiveRow } from './markdown-live.ts'
import { ImageSizeContext } from './ImageSize.tsx'
import { moveImage } from './image-size.ts'
import type { Resize } from './ImageSize.tsx'

import type { EditorDrafts } from './editor-drafts.ts'

interface Props {
  matches?: LiveMatches
  drafts?: EditorDrafts
  slot?: string
  diaryActions?: (line: number) => ReactNode
  paragraphActions?: (line: number) => ReactNode
  center: boolean
  focus: boolean
  dropImage: (data: DataTransfer, at?: number) => void
  rows: LiveRow[]
  prose: readonly boolean[]
  commit: (value: string, caret: number) => void
  enabled: boolean
  field: RefObject<HTMLTextAreaElement>
  value: string
  children: ReactNode
  readImage: MarkdownBodyProps['readImage']
  check: (line: number) => void
  editTable: (offset: number, row: number, column: number) => void
  resize: (source: string, start: number, ...args: Parameters<Resize>) => boolean
}

// Rerender only changed lines. Long diaries can contain hundreds of rows,
// some of which hold images whose decrypted object URLs should stay alive.
const RenderedRow = memo(function RenderedRow({ source, line, indent, number, readImage, check, collapsed, activeCell }: {
  activeCell?: MarkdownBodyProps['activeCell']
  source: string; line: number; indent: number; number?: number; collapsed: boolean
} & Pick<Props, 'readImage' | 'check'>) {
  return <div className="fl-md-row fl-memo-body" data-line={line} style={{ paddingLeft: indent + 'ch' }}
    ref={(node) => {
      const ordered = number === undefined ? null : node?.querySelector('ol')
      if (ordered) ordered.start = number!
    }}>
    {source.trim() && <button type="button" className="fl-grip" draggable title="拖动排序，点击操作段落"
      aria-label={'段落操作 ' + (line + 1)} />}
    {/^ {0,3}#{1,6}\s/.test(source) && <button type="button" className="fl-fold" aria-expanded={!collapsed}
      aria-label={(collapsed ? '展开章节 ' : '折叠章节 ') + source.replace(/^\s*#+\s*/, '')} />}
    <MarkdownBody editing activeCell={activeCell} content={source} readImage={readImage} onTaskToggle={() => check(line)} />
  </div>
})

// A single observer per scroll container batches groups entering and leaving
// the viewport during a jump. Unobserving a group releases its setter.
const observers = new WeakMap<Element, IntersectionObserver>()
const visibleRuns = new WeakMap<Element, (visible: boolean) => void>()

/** Keep a single spacer for distant paragraphs. Wrapped prose uses one text
 * node with the same line breaks so font changes and resizes stay accurate.
 * Pass the source slice instead of a closure over the whole document. */
const ParagraphRun = memo(function ParagraphRun({ first, source, lines, tasks = 0, quotes = 0, show, check, readImage }: {
  show: boolean
  first: number; source: string; lines: number; tasks?: number; quotes?: number
} & Pick<Props, 'check' | 'readImage'>) {
  const ref = useRef<HTMLDivElement>(null)
  const [visible, setVisible] = useState(typeof IntersectionObserver === 'undefined')
  useLayoutEffect(() => {
    const node = ref.current
    const root = node?.parentElement
    if (!node || !root || typeof IntersectionObserver === 'undefined') return
    let observer = observers.get(root)
    if (!observer) {
      observer = new IntersectionObserver(entries => {
        for (const entry of entries) visibleRuns.get(entry.target)?.(entry.isIntersecting)
      }, { root, rootMargin: '850px 0px' })
      observers.set(root, observer)
    }
    visibleRuns.set(node, setVisible)
    observer.observe(node)
    return () => {
      observer.unobserve(node)
      visibleRuns.delete(node)
    }
  }, [])
  // Quotes have 2px block padding on either side. Task controls are 27px tall.
  const height = tasks || quotes ? 'calc(' + (lines - tasks) + 'lh + ' + tasks + ' * max(1lh, 27px) + ' + quotes * 4 + 'px)'
    : lines + 'lh'
  const mounted = visible || show
  return <div ref={ref} data-line={first} className="fl-md-run" style={!mounted && lines ? { height } : undefined}>
    {mounted ? source.split('\n').map((text, i) =>
      <RenderedRow key={i} source={text} line={first + i} indent={0} collapsed={false} check={check} readImage={readImage}
        number={/^\d{1,9}[.)]\s/.test(text) ? Number.parseInt(text, 10) : undefined} />
    ) : !lines && <div className="fl-md-spacer fl-memo-body" aria-hidden="true">
      {source.endsWith('\n') ? source + '\u200b' : source}
    </div>}
  </div>
})

/** Hit testing uses the rendered text only. The caret itself is always placed
 * in the original source, even for a backward selection or a wrapped line. */
function rangeAt(element: HTMLElement, x: number, y: number) {
  const doc = element.ownerDocument as Document & {
    caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null
  }
  const point = doc.caretPositionFromPoint?.(x, y)
  const range = point ? doc.createRange() : doc.caretRangeFromPoint?.(x, y)
  if (point) range?.setStart(point.offsetNode, point.offset)
  return range && element.contains(range.startContainer) ? range : undefined
}

function visibleLength(range: Range) {
  const visible = range.cloneContents()
  visible.querySelectorAll('.fl-alert-head button, [data-default-title], .fl-size-badge, .fl-size-reset, .fl-image-options').forEach(node => node.remove())
  // A MathML tree has different text lengths before/after loading. Map it
  // to one caret stop even when a formula contains nested fractions.
  visible.querySelectorAll('.fl-inline-math').forEach(node => node.replaceWith('▧'))
  visible.querySelectorAll<HTMLElement>('[data-fn-source]').forEach(node => node.replaceWith(node.dataset.fnSource!))
  return visible.textContent?.length ?? 0
}

/** A card can combine several lines in one paragraph. Resolve the clicked
 * visual line before applying the editor's Markdown-to-source offsets. */
export function cardCaret(element: HTMLElement, rows: LiveRow[], x: number, y: number) {
  let line = Number(element.dataset.sourceLine)
  if (element.matches('.fl-para')) {
    const point = rangeAt(element, x, y)
    const before = element.ownerDocument.createRange()
    before.selectNodeContents(element)
    if (point) before.setEnd(point.startContainer, point.startOffset)
    const fragment = before.cloneContents()
    fragment.querySelectorAll('.fl-inline-math').forEach(node => node.replaceWith('▧'))
    fragment.querySelectorAll<HTMLElement>('[data-fn-source]').forEach(node => node.replaceWith(node.dataset.fnSource!))
    const text = fragment.textContent ?? ''
    line += text.split('\n').length - 1
    const row = rows.find(r => r.line === line)
    if (row) return liveCaret(row, text.length - text.lastIndexOf('\n') - 1)
  }
  const row = rows.find(r => r.line === line)
  if (row) return hit(element, row, x, y)
  return undefined
}

function hit(element: HTMLElement, row: LiveRow, x: number, y: number) {
  const range = rangeAt(element, x, y)
  if (!range) return row.end
  const node = range.startContainer
  const point = node instanceof Element ? node : node.parentElement
  const part = point?.closest<HTMLElement>('[data-quote-line]')
  const label = part ? part.querySelector('.fl-code code') ?? part :
    element.querySelector(':scope > .fl-task > .fl-task-text, :scope > li > .fl-task > .fl-task-text, :scope > .fl-code-wrap .fl-code code, :scope > .fl-code code') ??
    (element.matches('li') ? element : element.querySelector('.fl-task-text')) ?? element
  if (!label.contains(range.startContainer)) return row.start + row.prefix
  const before = element.ownerDocument.createRange()
  before.selectNodeContents(label)
  before.setEnd(range.startContainer, range.startOffset)
  const n = point?.closest('.fl-block-preview') ? 0 : visibleLength(before)
  return part ? quoteCaret(row, Number(part.dataset.quoteLine), Number(part.dataset.quoteDepth ?? 0), n) : liveCaret(row, n)
}

/** A visual layer only. All changes, including IME and undo, still run on
 * the original textarea. data-from/to refer to offsets within the active row. */
function InlineRow({ source, at, layout }: {
  source: string; at: number; layout: NonNullable<ReturnType<typeof liveInline>>
}) {
  const caret = <span key={at} className="fl-md-caret" />
  return <div aria-hidden="true" className={'fl-md-inline fl-memo-body' + (layout.level ? ' fl-md-h' : '')}
    data-level={layout.level}>
    {layout.parts.map(({ start, end, raw, token }) => {
      const text = source.slice(start, end)
      return <span key={start} data-from={start} data-to={end} data-raw={raw}>
        {at === start && caret}
        {!raw ? renderTokens([token]) : start < at && at < end
          ? <>{source.slice(start, at)}{caret}{source.slice(at, end)}</> : text}
      </span>
    })}
    {at === source.length && caret}
  </div>
}

function inlineHit(layer: HTMLElement, source: string, x: number, y: number) {
  const point = rangeAt(layer, x, y)
  if (!point) return source.length
  const node = point.startContainer
  const part = (node instanceof Element ? node : node.parentElement)?.closest<HTMLElement>('[data-from]')
  if (!part) return point.startOffset === 0 ? 0 : source.length
  const before = layer.ownerDocument.createRange()
  before.selectNodeContents(part)
  before.setEnd(node, point.startOffset)
  const visible = visibleLength(before)
  const start = Number(part.dataset.from)
  return start + (part.dataset.raw === 'true' ? visible :
    inlineOffset(source.slice(start, Number(part.dataset.to)), visible))
}

export function markdownScroller(field: HTMLTextAreaElement) {
  return field.closest<HTMLElement>('.fl-md-live') ?? field
}

/** Distant rows first use estimated heights. When a jump reveals wrapped
 * text the browser measures those rows across subsequent frames. Keep the
 * requested line anchored through this short layout pass. User input wins. */
export function revealCaret(field: HTMLTextAreaElement, offset: number, savedScroll?: number) {
  const panel = markdownScroller(field)
  const caret = field.selectionStart
  let frame = 0
  let remaining = panel.dataset.long ? 8 : 1
  const stop = () => {
    cancelAnimationFrame(frame)
    for (const event of events) panel.removeEventListener(event, stop)
  }
  const events = ['wheel', 'touchstart', 'keydown', 'pointerdown', 'input']
  const align = () => {
    if (!field.isConnected || field.selectionStart !== caret) return stop()
    const clip = field.closest<HTMLElement>('.fl-md-clip[data-active=true]')
    if (panel === field) {
      if (savedScroll !== undefined) panel.scrollTop = savedScroll
      return stop()
    }
    if (clip && clip.offsetHeight <= panel.clientHeight) {
      panel.scrollTop = Math.max(0, clip.offsetTop - offset)
      const grip = panel.querySelector<HTMLElement>('.fl-active-grip')
      if (grip) grip.style.top = clip.offsetTop + 'px'
    } else if (savedScroll !== undefined) panel.scrollTop = savedScroll
    if (--remaining > 0) frame = requestAnimationFrame(align)
    else stop()
  }
  for (const event of events) panel.addEventListener(event, stop, { passive: true })
  frame = requestAnimationFrame(align)
  return stop
}

/** Keep one textarea mounted in every display style. A clip exposes the current
 * source rows. The two invisible measures have the same wrapping as the field,
 * so the editable slice follows native arrow keys, undo, selections and IME. */
export function MarkdownLive({ matches, drafts, slot, enabled, field, value, children, readImage, check, editTable, resize, rows, prose, commit, center, focus, dropImage, diaryActions, paragraphActions }: Props) {
  const panel = useRef<HTMLDivElement>(null)
  const [columns, setColumns] = useState(12)
  const long = enabled && rows.length > 240
  useLayoutEffect(() => {
    const el = panel.current
    if (!el || !enabled) return
    const measure = () => {
      const style = getComputedStyle(el)
      const size = parseFloat(style.fontSize)
      setColumns(Math.max(0, Math.floor((el.clientWidth - 60) / (size * 1.15))))
      // The line being typed sits in the middle: half the panel, less half a line.
      const line = parseFloat(style.lineHeight) || size * 1.8
      if (center) el.style.setProperty('--typewriter-pad', Math.max(0, el.clientHeight / 2 - line / 2) + 'px')
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => { observer.disconnect(); el.style.removeProperty('--typewriter-pad') }
  }, [center, enabled])
  const prefix = useRef<HTMLDivElement>(null)
  const clip = useRef<HTMLDivElement>(null)
  const measure = useRef<HTMLDivElement>(null)
  const [composing, setComposing] = useState(false)
  const [cursor, setCursor] = useState({ from: 0, to: 0, focused: false })
  const [folds, setFolds] = useState(() => new Set(slot ? drafts?.preference<string[]>('folds:' + slot, []) : []))
  const lastFolds = useRef(folds)
  useLayoutEffect(() => {
    if (lastFolds.current === folds) return
    lastFolds.current = folds
    if (slot) void drafts?.savePreference('folds:' + slot, [...folds])
  }, [drafts, folds, slot])
  const [menu, setMenu] = useState<number>()
  const [cell, setCell] = useState<{ block: LiveRow; row: number; column: number }>()
  const moving = useRef<number>()
  const picture = useRef<{ index: number; source: string }>()
  const drop = useRef<HTMLElement>()
  const clearDrop = () => {
    if (drop.current) delete drop.current.dataset.drop
    drop.current = undefined
  }
  const sync = useCallback(() => {
    const el = field.current
    if (!el) return
    const { selectionStart: from, selectionEnd: to } = el
    const focused = el.ownerDocument.activeElement === el
    setCursor((c) => c.from === from && c.to === to && c.focused === focused ? c : { from, to, focused })
  }, [field])
  useLayoutEffect(() => {
    const el = field.current
    if (!enabled || !el) return
    sync()
    // Handle input through React below so the new caret and the parent's
    // onChange text commit together. A native listener can run one render
    // ahead and briefly turn the following image into the active source row.
    const events = ['select', 'focus', 'blur', 'click', 'keyup', 'selectionchange']
    for (const name of events) el.addEventListener(name, sync)
    el.ownerDocument.addEventListener('selectionchange', sync)
    return () => {
      for (const name of events) el.removeEventListener(name, sync)
      el.ownerDocument.removeEventListener('selectionchange', sync)
    }
  }, [enabled, field, sync])
  const { first, last } = liveRange(rows, cursor.from, cursor.to)
  const active = enabled && (cursor.focused || !value)
  // Focus mode dims everything but the block being edited. Kept as a set of
  // line numbers on the panel and resolved in CSS, so a row re-rendering and
  // the caret moving are independent: long documents reuse most row elements.
  const focusLines = useMemo(() => (focus && active ? new Set(focusBlock(rows, first).map(i => rows[i]!.line)) : undefined),
    [focus, active, rows, first])
  // Marking rows in the DOM rather than through their props: rows are reused
  // between renders on purpose (see RenderedRow), and a moved caret must not
  // re-render every one of them. Runs after every render — it only sets and
  // clears an attribute, so it cannot cause one — and watches for rows that
  // scroll in later, which a long document renders only when they are near.
  const marked = useRef(new Set<HTMLElement>())
  const markFocus = useCallback(() => {
    const el = panel.current
    if (!el || (!focusLines && !marked.current.size)) return
    const next = new Set<HTMLElement>()
    if (focusLines) {
      // A paragraph may itself span thousands of lines. Walk the rendered
      // nodes once, instead of doing a subtree search per source line.
      for (const row of el.querySelectorAll<HTMLElement>('.fl-md-row')) {
        if (!focusLines.has(Number(row.dataset.line))) continue
        next.add(row)
        if (!marked.current.has(row)) row.dataset.inFocus = 'true'
      }
    }
    for (const row of marked.current) if (!next.has(row)) delete row.dataset.inFocus
    marked.current = next
  }, [focusLines])
  useLayoutEffect(markFocus, [markFocus])
  useLayoutEffect(() => {
    const el = panel.current
    if (!focusLines || !el || typeof MutationObserver === 'undefined') return
    const observer = new MutationObserver(markFocus)
    observer.observe(el, { childList: true, subtree: true })
    return () => observer.disconnect()
  }, [focusLines, markFocus])
  const search = useMemo(() => liveFindRows(rows, matches), [rows, matches])
  useLiveHighlights(panel, search, active)
  // Searching can temporarily reveal a folded chapter without changing the
  // stored folds. Locating a result uses the usual caret-based expansion.
  const peek = !active ? search?.first : undefined
  const { folded, collapsedLines } = useMemo(() => {
    const hidden = new Set<number>()
    const collapsedLines = new Set<number>()
    if (folds.size) rows.forEach((row, i) => {
      if (!folds.has(row.line + row.source)) return
      const until = sectionEnd(rows, i)
      if (peek !== undefined && peek > i && peek < until) return
      collapsedLines.add(row.line)
      for (let j = i + 1; j < until; j++) hidden.add(rows[j]!.line)
    })
    return { folded: hidden, collapsedLines }
  }, [rows, folds, peek])
  useLayoutEffect(() => {
    if (!active || !folded.size || !rows.slice(first, last + 1).some(r => folded.has(r.line))) return
    // Reveal only ancestors intersecting this selection. Unrelated chapters
    // stay collapsed, even when jumping directly into a nested section.
    setFolds(previous => {
      const next = new Set(previous)
      for (let i = 0; i < last; i++) {
        const row = rows[i]!
        const key = row.line + row.source
        if (next.has(key) && sectionEnd(rows, i) > first) next.delete(key)
      }
      return next
    })
  }, [active, first, last, rows, folded])
  const start = rows[first]?.start ?? 0
  const end = rows[last]?.end ?? 0
  const current = value.slice(start, end)
  const inline = useMemo(() => active && !composing && cursor.from === cursor.to
    ? liveInline(current, cursor.from - start) : null, [active, composing, current, cursor, start])
  // Refit synchronously when returning to the native caret after a compact
  // line expands (selection, IME or entering the only mark on the line).
  const compact = !!inline
  const toggle = useRef(check)
  toggle.current = check
  const checkLine = useCallback((line: number) => toggle.current(line), [])
  useLayoutEffect(() => {
    const el = field.current
    const viewport = panel.current
    const frame = clip.current
    if (!enabled || !el || !frame || !viewport) return
    sync()
    const fit = () => {
      const height = prefix.current?.offsetHeight ?? 0
      el.style.top = -height + 'px'
      el.style.height = height + frame.offsetHeight + 40 + 'px'
      el.scrollTop = 0
    }
    fit()
    const observer = new ResizeObserver(fit)
    observer.observe(frame)
    if (prefix.current) observer.observe(prefix.current)
    return () => {
      observer.disconnect()
      el.style.removeProperty('top')
      el.style.removeProperty('height')
    }
  // A selection can extend to another row without changing its start. Fit
  // before revealing the moving end, while the browser still scrolls the field.
  }, [enabled, field, start, last, active, compact, sync])

  useLayoutEffect(() => {
    const viewport = panel.current
    const frame = clip.current
    const node = measure.current?.firstChild
    if (!active || !cursor.focused || !viewport || !frame || !node) return
    let top = frame.offsetTop
    let bottom = top + frame.offsetHeight
    if (center || frame.offsetHeight > viewport.clientHeight) {
      // For a long paragraph or selection reveal just the moving end.
      const at = (field.current?.selectionDirection === 'backward' ? cursor.from : cursor.to) - start
      const range = node.ownerDocument!.createRange()
      range.setStart(node, Math.min(Math.max(0, at), node.textContent?.length ?? 0))
      range.collapse(true)
      const rect = frame.querySelector('.fl-md-caret')?.getBoundingClientRect() ?? range.getBoundingClientRect()
      if (!rect.height) return
      top += rect.top - frame.getBoundingClientRect().top - 4
      bottom = top + rect.height + 8
    }
    if (center) viewport.scrollTop = (top + bottom - viewport.clientHeight) / 2
    else if (top < viewport.scrollTop) viewport.scrollTop = top
    else if (bottom > viewport.scrollTop + viewport.clientHeight) viewport.scrollTop = bottom - viewport.clientHeight
  }, [active, cursor, field, start, current, center, columns, inline])

  const place = useCallback((anchor: number, focus: number) => {
    const el = field.current
    if (!el) return
    el.focus({ preventScroll: true })
    el.setSelectionRange(Math.min(anchor, focus), Math.max(anchor, focus), focus < anchor ? 'backward' : 'forward')
    sync()
  }, [field, sync])
  const point = (target: Element, x: number, y: number) => {
    if (!panel.current?.contains(target)) return undefined
    const math = target.closest('.fl-inline-math')
    if (math) {
      // A click on the rendered formula opens its TeX in the native field.
      const parent = math.closest<HTMLElement>('.fl-md-row, .fl-md-inline')
      const activeLine = parent?.classList.contains('fl-md-inline')
      const line = activeLine ? parent?.parentElement : parent
      const row = rows.find(r => r.line === Number(line?.dataset.line))
      if (row && parent) {
        const part = math.closest<HTMLElement>('[data-from]')
        const before = math.ownerDocument.createRange()
        const quote = math.closest<HTMLElement>('[data-quote-line]')
        before.selectNodeContents(part ?? quote ?? math.closest('.fl-task-text') ?? parent)
        before.setEndAfter(math)
        const n = visibleLength(before)
        const base = Number(part?.dataset.from ?? 0)
        const end = part ? row.start + base + inlineOffset(row.source.slice(base, Number(part.dataset.to)), n)
          : quote ? quoteCaret(row, Number(quote.dataset.quoteLine), 0, n) : liveCaret(row, n)
        return Math.max(row.start, end - 1)
      }
    }
    const layer = target.closest<HTMLElement>('.fl-md-inline')
    if (layer) {
      const row = rows.find(r => r.line === Number(layer.parentElement?.dataset.line))
      if (row) return row.start + inlineHit(layer, row.source, x, y)
    }
    const element = target.closest<HTMLElement>('.fl-md-row')
    const row = element && rows.find((r) => r.line === Number(element.dataset.line))
    return element && row ? hit(element, row, x, y) : undefined
  }
  const press = (e: MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement
    if (e.button !== 0 || target === field.current) return
    const bounds = e.currentTarget.getBoundingClientRect()
    if (e.clientX - bounds.left > e.currentTarget.clientWidth) return
    const offset = point(target, e.clientX, e.clientY) ?? value.length
    e.preventDefault()
    const anchor = e.shiftKey ? (field.current?.selectionDirection === 'backward' ? cursor.to : cursor.from) : offset
    const doc = e.currentTarget.ownerDocument
    // Expanding Markdown mid-drag shifts the words under the pointer. Keep
    // the visual row stable and transfer its selection to the field on release.
    const origin = rangeAt(e.currentTarget, e.clientX, e.clientY)
    let focus = offset
    const highlights = doc.defaultView?.CSS.highlights
    const move = (event: globalThis.MouseEvent) => {
      if (!(event.buttons & 1)) return cancel()
      const { clientX: x, clientY: y } = event
      const el = measure.current
      let to = point(event.target as Element, x, y)
      if (to === undefined && el && event.target === field.current) {
        el.classList.add('fl-md-hit')
        const pos = rangeAt(el, x, y)
        el.classList.remove('fl-md-hit')
        if (pos && pos.startContainer === el.firstChild) to = Number(el.dataset.start) + pos.startOffset
      }
      if (to === undefined) return
      focus = to
      const end = panel.current && rangeAt(panel.current, x, y)
      if (highlights && origin && end && event.target !== field.current) {
        // Updating document.getSelection() would reset the focused textarea.
        const range = doc.createRange()
        const [left, right] = origin.compareBoundaryPoints(Range.START_TO_START, end) <= 0 ? [origin, end] : [end, origin]
        range.setStart(left.startContainer, left.startOffset)
        range.setEnd(right.startContainer, right.startOffset)
        highlights.set('flomoMarkdownDrag', new Highlight(range))
      }
    }
    const cancel = () => {
      doc.removeEventListener('mousemove', move)
      doc.removeEventListener('mouseup', finish)
      doc.defaultView?.removeEventListener('blur', cancel)
      highlights?.delete('flomoMarkdownDrag')
    }
    const finish = () => {
      cancel()
      if (field.current?.value === value) place(anchor, focus)
    }
    doc.addEventListener('mousemove', move)
    doc.addEventListener('mouseup', finish)
    doc.defaultView?.addEventListener('blur', cancel)
  }
  const perform = (from: number, at: number, action: 'copy' | 'move' | 'delete') => {
    setMenu(undefined)
    const edit = changeBlock(rows, from, at, action)
    if (edit) { setFolds(new Set()); commit(edit.value, edit.caret) }
  }
  const cache = useRef(new Map<number, { row: LiveRow; image: Props['readImage']; collapsed: boolean; element: ReactNode }>())
  const cellInput = (block: LiveRow): MarkdownBodyProps['activeCell'] => {
    if (!cell || cell.block !== block) return
    const { row, column } = cell
    const edit = tableCell(block.source, row, column)
    if (!edit) return
    const input = <input className="fl-inline-cell" aria-label="快速编辑单元格" autoFocus defaultValue={edit.text}
      onFocus={e => e.currentTarget.select()} onKeyDown={e => {
        if (e.nativeEvent.isComposing || e.keyCode === 229 || !['Enter', 'Escape'].includes(e.key)) return
        e.preventDefault()
        e.stopPropagation()
        if (e.key === 'Escape') e.currentTarget.value = edit.text
        e.currentTarget.blur()
      }} onBlur={e => {
        setCell(undefined)
        const el = field.current
        if (!el || el.value.slice(block.start, block.end) !== block.source) return
        const next = edit.replace(e.currentTarget.value)
        if (next === block.source) return
        const caret = el.selectionStart
        commit(el.value.slice(0, block.start) + next + el.value.slice(block.end),
          caret < block.start ? caret : Math.max(block.end, caret) + next.length - block.source.length)
      }} />
    return { row, column, input }
  }
  useLayoutEffect(() => {
    if (cache.current.size > rows.length + 50) cache.current.clear()
  }, [rows.length])
  const notes = useMemo(() => {
    if (!enabled || !value.includes('[^') || !value.includes(']:')) return null
    const notes = liveFootnotes(rows)
    return notes.size ? { notes, jump: (at: number) => place(at, at) } : null
  }, [enabled, rows, value, place])
  const imageKeys = useMemo(() => value.includes('![') ? imageRowKeys(rows) : null, [rows, value])
  const render = (r: LiveRow) => {
    if (folded.has(r.line)) return null
    const prior = cache.current.get(r.line)
    const collapsed = collapsedLines.has(r.line)
    const activeCell = cellInput(r)
    if (!activeCell && prior && prior.image === readImage && prior.collapsed === collapsed &&
      prior.row.source === r.source && prior.row.indent === r.indent && prior.row.number === r.number) return prior.element
    const key = imageKeys?.get(r.line) ?? r.line
    const row = <RenderedRow key={key} source={r.source} line={r.line}
      activeCell={activeCell} indent={r.indent} number={r.number} readImage={readImage} check={checkLine} collapsed={collapsed} />
    if (r.source.includes('![')) return <ImageSizeContext.Provider key={key}
      value={(...args) => resize(r.source, r.start, ...args)}>{row}</ImageSizeContext.Provider>
    if (!activeCell) cache.current.set(r.line, { row: r, image: readImage, collapsed, element: row })
    return row
  }
  // Keep stable sibling keys when a dialog temporarily takes focus. Image
  // elements and their decrypted object URLs must survive the active row moving.
  const ordinary = (i: number) => prose[i] && !folded.has(rows[i]!.line)
  const append = (content: ReactNode[], start: number, end: number) => {
    for (let i = start; i < end;) {
      const row = rows[i]!
      if (!long || folded.has(row.line)) { content.push(render(row)); i++; continue }
      if (!prose[i]) {
        const begin = i
        let quotes = 0, tasks = 0
        while (i < end && i - begin < 32) {
          const item = rows[i]!
          if (folded.has(item.line)) break
          if (!prose[i]) {
            const kind = shortItem(item, columns)
            if (!kind) break
            if (kind === 'quote') quotes++
            if (kind === 'task') tasks++
          } else if (item.source.length > columns) break
          i++
        }
        if (i - begin < 2) {
          content.push(render(row))
          i = begin + 1
        } else content.push(<ParagraphRun key={'run' + row.line} show={peek !== undefined && peek >= begin && peek < i} first={row.line} lines={i - begin} tasks={tasks} quotes={quotes}
          source={value.slice(row.start, rows[i - 1]!.end)} check={checkLine} readImage={readImage} />)
        continue
      }
      const begin = i++
      let width = row.source.length
      while (i < end && i - begin < 32 && ordinary(i)) width = Math.max(width, rows[i++]!.source.length)
      if (i - begin < 3) {
        for (let j = begin; j < i; j++) content.push(render(rows[j]!))
      } else content.push(<ParagraphRun key={'run' + row.line} show={peek !== undefined && peek >= begin && peek < i} first={row.line} lines={width <= columns ? i - begin : 0}
        source={value.slice(row.start, rows[i - 1]!.end)} check={checkLine} readImage={readImage} />)
    }
  }
  // Typing within the active row changes source offsets but leaves both
  // neighbouring slices intact. Reuse their grouped elements. Image handles
  // and table inputs capture offsets, so rebuild them on document changes.
  const preceding = active ? value.slice(0, start) : ''
  const reuse = long && active && !imageKeys && !cell && !folds.size
  const around = useMemo(() => {
    const nodes: ReactNode[] = []
    if (enabled) append(nodes, 0, active ? first : rows.length)
    const clipIndex = nodes.length
    nodes.push(null)
    if (active) append(nodes, last + 1, rows.length)
    return { nodes, clipIndex }
  }, [enabled, active, long, columns, first, last, folds, peek, cell, checkLine, readImage,
    reuse ? preceding : rows, reuse ? value.slice(end) : null, rows[last + 1]?.line, imageKeys && resize])
  const content = around.nodes.slice()
  content[around.clipIndex] = <div key="source" ref={clip} className="fl-md-clip" data-line={rows[first]?.line} data-active={active} data-inline={compact}>
        {active && <>
          <div ref={prefix} aria-hidden="true" className="fl-md-measure fl-md-prefix">{preceding}</div>
          <div ref={measure} aria-hidden="true" data-start={start} className="fl-md-measure">
            {current + (!current || current.endsWith('\n') ? '\u200b' : '')}
          </div>
        </>}
        {inline && <HeadingContext.Provider value={null}><LiveNotes.Provider value={null}>
          <InlineRow layout={inline} source={current} at={cursor.from - start} />
        </LiveNotes.Provider></HeadingContext.Provider>}
        {children}
      </div>
  // The source clip replaces the rendered row entirely. Keep a touch target
  // in its gutter so the active paragraph is actionable without blurring it.
  const grip = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    const frame = clip.current
    const button = grip.current
    if (!frame || !button || !button.offsetWidth) return
    const place = () => { button.style.top = frame.offsetTop + 'px' }
    place()
    const observer = new ResizeObserver(place)
    observer.observe(frame)
    if (panel.current) observer.observe(panel.current)
    return () => observer.disconnect()
  }, [first, active, enabled, !!rows[first]?.source.trim(), rows.length, folds, columns])
  const level = (delta: 1 | -1) => menu !== undefined && shiftSection(rows, menu, delta)
  const shift = (delta: 1 | -1) => {
    const next = level(delta)
    if (next) { setMenu(undefined); setFolds(new Set()); commit(next.value, next.caret) }
  }
  return (
    <div ref={panel} className={enabled ? 'fl-md-live' : 'fl-md-plain'} data-long={long || undefined}
      data-rows={enabled && (rows.length > 1 || !active) || undefined}
      onKeyDownCapture={e => {
        if (e.key === 'Escape' && menu !== undefined && !e.nativeEvent.isComposing) {
          e.preventDefault()
          e.stopPropagation()
          setMenu(undefined)
          field.current?.focus({ preventScroll: true })
        }
      }}
      data-center={center} data-focus={focusLines ? 'true' : undefined}
      onCompositionStart={e => { if (e.target === field.current) setComposing(true) }}
      onCompositionEnd={e => { if (e.target === field.current) { setComposing(false); sync() } }}
      onInput={enabled ? e => { if (e.target === field.current) sync() } : undefined}
      onClick={enabled ? e => {
        const target = e.target as HTMLElement
        const line = Number(target.closest<HTMLElement>('.fl-md-row')?.dataset.line)
        const index = rows.findIndex(r => r.line === line)
        if (target.closest('.fl-grip')) setMenu(menu === index ? undefined : index)
        else if (!target.closest('summary')) setMenu(undefined)
        if (index < 0 || !target.closest('.fl-fold')) return
        const r = rows[index]!
        const key = r.line + r.source
        const next = new Set(folds)
        if (next.has(key)) next.delete(key)
        else {
          if (first > index && first < sectionEnd(rows, index)) field.current?.blur()
          next.add(key)
        }
        setFolds(next)
      } : undefined}
      onDragStart={e => {
        const target = e.target as Element
        const tile = target.closest('.fl-image-size')
        const node = target.closest<HTMLElement>('.fl-md-row')
        if (!node || (!tile && !target.closest('.fl-grip'))) return
        const from = rows.findIndex(r => r.line === Number(node.dataset.line))
        if (from < 0) return
        moving.current = from
        if (tile) {
          picture.current = { index: Array.from(node.querySelectorAll('.fl-image-size')).indexOf(tile), source: rows[from]!.source }
          e.dataTransfer.clearData()
          e.dataTransfer.setData('application/x-flomo-image', String(from))
        } else e.dataTransfer.setData('text/plain', rows[from]!.source)
        e.dataTransfer.effectAllowed = 'move'
      }}
      onDragOver={e => {
        if (moving.current === undefined && e.dataTransfer.types.includes('Files')) {
          e.preventDefault()
          e.dataTransfer.dropEffect = 'copy'
          return
        }
        if (moving.current === undefined) return
        e.preventDefault()
        const node = (e.target as Element).closest<HTMLElement>('.fl-md-row, .fl-md-clip')
        clearDrop()
        if (!node) return
        drop.current = node
        const rect = node.getBoundingClientRect()
        node.dataset.drop = e.clientY < rect.top + rect.height / 2 ? 'before' : 'after'
      }}
      onDrop={e => {
        if (moving.current === undefined && e.dataTransfer.types.includes('Files')) {
          e.preventDefault()
          dropImage(e.dataTransfer, point(e.target as Element, e.clientX, e.clientY) ?? field.current?.selectionEnd)
          return
        }
        if (moving.current === undefined) return
        e.preventDefault()
        const node = drop.current
        const at = rows.findIndex(r => r.line === Number(node?.dataset.line))
        if (node && at >= 0) {
          const dest = at + Number(node.dataset.drop === 'after')
          const image = picture.current
          if (!image) perform(moving.current, dest, 'move')
          else if (image.source === rows[moving.current]?.source) {
            const edit = moveImage(rows, moving.current, image.index, dest)
            if (edit) { setFolds(new Set()); commit(edit.value, edit.caret) }
          }
        }
        picture.current = undefined
        moving.current = undefined
        clearDrop()
      }}
      onDragEnd={() => { moving.current = undefined; picture.current = undefined; clearDrop() }}
      onMouseDown={enabled ? (e) => {
        if ((e.target as Element).closest('.fl-active-grip')) { e.preventDefault(); return }
        if ((e.target as Element).closest('.fl-grip, .fl-inline-cell, .fl-image-size img, .fl-block-menu summary')) return
        if (cell) panel.current?.querySelector<HTMLInputElement>('.fl-inline-cell')?.blur()
        if (!(e.target as Element).closest('.fl-block-menu')) setMenu(undefined)
        if ((e.target as Element).closest('.fl-embed') && !(e.target as Element).closest('button, a')) {
          e.preventDefault()
          const line = Number((e.target as Element).closest<HTMLElement>('.fl-md-row')?.dataset.line)
          const row = rows.find(r => r.line === line)
          if (row) { field.current?.focus(); field.current?.setSelectionRange(row.start, row.start) }
        } else if ((e.target as Element).closest('button, a, th, td, .fl-code-head')) e.preventDefault()
        else press(e)
      } : undefined}
      onClickCapture={enabled ? (e) => {
        if ((e.target as Element).closest('button, input, .fl-embed')) return
        const cell = (e.target as Element).closest<HTMLTableCellElement>('td, th')
        if (!cell) return
        const line = Number(cell.closest<HTMLElement>('.fl-md-row')?.dataset.line)
        const row = rows.find((r) => r.line === line)
        if (!row) return
        const index = (cell.parentElement as HTMLTableRowElement).rowIndex
        if (e.shiftKey) setCell({ block: row, row: index, column: cell.cellIndex })
        else editTable(row.start, index, cell.cellIndex)
      } : undefined}>
      <LiveNotes.Provider value={notes}>{content}</LiveNotes.Provider>
      {active && rows.length > 1 && rows[first]?.source.trim() && <button type="button" className="fl-grip fl-active-grip"
        ref={grip} aria-label="当前段落操作" aria-expanded={menu === first}
        onClick={e => { e.stopPropagation(); setMenu(menu === first ? undefined : first) }} />}
      {enabled && menu !== undefined && rows[menu] && <div className="fl-block-menu"
        onClick={e => { if ((e.target as Element).closest('button')) setMenu(undefined) }}
        style={{ top: (menu === first && active ? clip.current :
          panel.current?.querySelector<HTMLElement>(`.fl-md-row[data-line="${rows[menu]!.line}"]`))?.offsetTop ?? 0 }}>
        <button type="button" onClick={() => perform(menu, menu, 'copy')}>创建副本</button>
        {diaryActions?.(rows[menu]!.line)}
        {paragraphActions?.(rows[menu]!.line)}
        {/^ {0,3}#{1,6}\s/.test(rows[menu]!.source) && <>
          <button type="button" disabled={!level(-1)} onClick={() => shift(-1)}>提升整节</button>
          <button type="button" disabled={!level(1)} onClick={() => shift(1)}>降低整节</button>
        </>}
        <button type="button" onClick={() => {
          if (window.confirm('删除选中段落及其下级内容？可撤销。')) perform(menu, menu, 'delete')
        }}>删除段落</button>
        <button type="button" onClick={() => setMenu(undefined)}>×</button>
      </div>}
    </div>
  )
}
