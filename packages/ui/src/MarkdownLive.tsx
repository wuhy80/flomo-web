import { memo, useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { MouseEvent, ReactNode, RefObject } from 'react'
import { MarkdownBody } from './MarkdownBody.tsx'
import type { MarkdownBodyProps } from './MarkdownBody.tsx'
import { liveCaret, liveRange, liveRows } from './markdown-live.ts'
import type { LiveRow } from './markdown-live.ts'
import { ImageSizeContext } from './ImageSize.tsx'
import type { Resize } from './ImageSize.tsx'

interface Props {
  enabled: boolean
  field: RefObject<HTMLTextAreaElement>
  value: string
  children: ReactNode
  readImage: MarkdownBodyProps['readImage']
  check: (line: number) => void
  editTable: (offset: number, row: number, column: number) => void
  resize: (source: string, start: number, ...args: Parameters<Resize>) => void
}

// Rerender only changed lines. Long diaries can contain hundreds of rows,
// some of which hold images whose decrypted object URLs should stay alive.
const RenderedRow = memo(function RenderedRow({ source, line, indent, number, readImage, check }: {
  source: string; line: number; indent: number; number?: number
} & Pick<Props, 'readImage' | 'check'>) {
  return <div className="fl-md-row fl-memo-body" data-line={line} style={{ paddingLeft: indent + 'ch' }}
    ref={(node) => {
      const ordered = number === undefined ? null : node?.querySelector('ol')
      if (ordered) ordered.start = number!
    }}>
    <MarkdownBody editing content={source} readImage={readImage} onTaskToggle={() => check(line)} />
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

function hit(element: HTMLElement, row: LiveRow, x: number, y: number) {
  const range = rangeAt(element, x, y)
  if (!range) return row.end
  const label = element.querySelector('.fl-task-text, .fl-code code') ?? element
  if (!label.contains(range.startContainer)) return row.start + row.prefix
  const before = element.ownerDocument.createRange()
  before.selectNodeContents(label)
  before.setEnd(range.startContainer, range.startOffset)
  return liveCaret(row, before.toString().length)
}

export function markdownScroller(field: HTMLTextAreaElement) {
  return field.closest<HTMLElement>('.fl-md-live') ?? field
}

/** Keep one textarea mounted in every display style. A clip exposes the current
 * source rows. The two invisible measures have the same wrapping as the field,
 * so the editable slice follows native arrow keys, undo, selections and IME. */
export function MarkdownLive({ enabled, field, value, children, readImage, check, editTable, resize }: Props) {
  const panel = useRef<HTMLDivElement>(null)
  const prefix = useRef<HTMLDivElement>(null)
  const clip = useRef<HTMLDivElement>(null)
  const measure = useRef<HTMLDivElement>(null)
  const [cursor, setCursor] = useState({ from: 0, to: 0, focused: false })
  const rows = useMemo(() => enabled ? liveRows(value) : [], [enabled, value])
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
    const events = ['input', 'select', 'focus', 'blur', 'click', 'keyup', 'selectionchange']
    for (const name of events) el.addEventListener(name, sync)
    el.ownerDocument.addEventListener('selectionchange', sync)
    return () => {
      for (const name of events) el.removeEventListener(name, sync)
      el.ownerDocument.removeEventListener('selectionchange', sync)
    }
  }, [enabled, field, sync])
  const { first, last } = liveRange(rows, cursor.from, cursor.to)
  const active = enabled && (cursor.focused || !value)
  const start = rows[first]?.start ?? 0
  const end = rows[last]?.end ?? 0
  const current = value.slice(start, end)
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
      el.style.top = -(prefix.current?.offsetHeight ?? 0) + 'px'
      el.style.height = 'auto'
      el.style.height = el.scrollHeight + 'px'
      el.scrollTop = 0
    }
    fit()
    const observer = new ResizeObserver(fit)
    observer.observe(viewport)
    return () => {
      observer.disconnect()
      el.style.removeProperty('top')
      el.style.removeProperty('height')
    }
  }, [enabled, field, start, end, value, active, sync])

  useLayoutEffect(() => {
    const viewport = panel.current
    const frame = clip.current
    const node = measure.current?.firstChild
    if (!active || !cursor.focused || !viewport || !frame || !node) return
    let top = frame.offsetTop
    let bottom = top + frame.offsetHeight
    if (frame.offsetHeight > viewport.clientHeight) {
      // For a long paragraph or selection reveal just the moving end.
      const at = (field.current?.selectionDirection === 'backward' ? cursor.from : cursor.to) - start
      const range = node.ownerDocument!.createRange()
      range.setStart(node, Math.min(Math.max(0, at), node.textContent?.length ?? 0))
      range.collapse(true)
      const rect = range.getBoundingClientRect()
      if (!rect.height) return
      top += rect.top - frame.getBoundingClientRect().top - 4
      bottom = top + rect.height + 8
    }
    if (top < viewport.scrollTop) viewport.scrollTop = top
    else if (bottom > viewport.scrollTop + viewport.clientHeight) viewport.scrollTop = bottom - viewport.clientHeight
  }, [active, cursor, field, start, current])

  const place = (anchor: number, focus: number) => {
    const el = field.current
    if (!el) return
    el.focus({ preventScroll: true })
    el.setSelectionRange(Math.min(anchor, focus), Math.max(anchor, focus), focus < anchor ? 'backward' : 'forward')
    sync()
  }
  const point = (target: Element, x: number, y: number) => {
    if (!panel.current?.contains(target)) return undefined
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
    const move = (event: globalThis.MouseEvent) => {
      if (!(event.buttons & 1)) return doc.removeEventListener('mousemove', move)
      const { clientX: x, clientY: y } = event
      const el = measure.current
      let to = point(event.target as Element, x, y)
      // The clicked row turned into a textarea after mousedown. Its hidden
      // mirror exposes DOM text offsets for the rest of this drag gesture.
      if (to === undefined && el && event.target === field.current) {
        el.classList.add('fl-md-hit')
        const pos = rangeAt(el, x, y)
        el.classList.remove('fl-md-hit')
        if (pos && pos.startContainer === el.firstChild) to = Number(el.dataset.start) + pos.startOffset
      }
      if (to !== undefined) place(anchor, to)
    }
    doc.addEventListener('mousemove', move)
    doc.addEventListener('mouseup', () => doc.removeEventListener('mousemove', move), { once: true })
    place(anchor, offset)
  }
  const render = (r: LiveRow) => {
    const row = <RenderedRow key={r.line} source={r.source} line={r.line}
      indent={r.indent} number={r.number} readImage={readImage} check={checkLine} />
    return r.source.includes('![') ? <ImageSizeContext.Provider key={r.line}
      value={(...args) => resize(r.source, r.start, ...args)}>{row}</ImageSizeContext.Provider> : row
  }
  return (
    <div ref={panel} className={enabled ? 'fl-md-live' : 'fl-md-plain'}
      onMouseDown={enabled ? (e) => {
        if ((e.target as Element).closest('button, th, td, .fl-code-head')) e.preventDefault()
        else press(e)
      } : undefined}
      onClickCapture={enabled ? (e) => {
        if ((e.target as Element).closest('button')) return
        const cell = (e.target as Element).closest<HTMLTableCellElement>('td, th')
        if (!cell) return
        const line = Number(cell.closest<HTMLElement>('.fl-md-row')?.dataset.line)
        const row = rows.find((r) => r.line === line)
        if (row) editTable(row.start, (cell.parentElement as HTMLTableRowElement).rowIndex, cell.cellIndex)
      } : undefined}>
      {enabled && rows.slice(0, active ? first : rows.length).map(render)}
      <div ref={clip} className="fl-md-clip" data-active={active}>
        {active && <>
          <div ref={prefix} aria-hidden="true" className="fl-md-measure fl-md-prefix">{value.slice(0, start)}</div>
          <div ref={measure} aria-hidden="true" data-start={start} className="fl-md-measure">
            {current + (!current || current.endsWith('\n') ? '\u200b' : '')}
          </div>
        </>}
        {children}
      </div>
      {active && rows.slice(last + 1).map(render)}
    </div>
  )
}
