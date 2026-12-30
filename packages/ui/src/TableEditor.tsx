/**
 * The table grid dialog, and the tool that opens it from a textarea.
 *
 * The field stays the single source of truth — no markdown is edited anywhere
 * but the textarea itself. When the caret sits inside a pipe table the dialog
 * loads that table's grid; from open air it starts a blank 2×2 one. Applying
 * serializes back through {@link stringifyTable} and splices the source lines,
 * so the user never types a pipe. Pipes within cells are escaped on save.
 *
 * @module @flomo/ui/TableEditor
 */

import type * as React from 'react'
import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'

import { parseBlocks, stringifyTable, tableRangeAt } from '@flomo/core'
import type { TableAlign, TableRange } from '@flomo/core'
import { sheetRows } from './smart-edit.ts'

/** One editable table as the grid sees it. */
export interface TableDraft {
  head: string[]
  rows: string[][]
  align: TableAlign[]
}

/** A fresh 2×2 grid for a brand-new table. */
export function blankTableDraft(): TableDraft {
  return { head: ['', ''], rows: [['', '']], align: [null, null] }
}

/**
 * The grid of the table covering `range`.
 *
 * The slice is read back through the same parser the card renders with, so a
 * hand-mangled table still lands as the closest thing the app understands.
 * @param content - the field's value.
 * @param range - the line span returned by {@linkcode tableRangeAt}.
 * @returns the draft grid.
 */
export function tableDraftAt(content: string, range: TableRange): TableDraft {
  const slice = content.split('\n').slice(range.startLine, range.endLine + 1).join('\n')
  const table = parseBlocks(slice).find((block) => block.type === 'table')
  if (table === undefined || table.type !== 'table') return blankTableDraft()
  return {
    head: [...table.head],
    rows: table.rows.map((row) => [...row]),
    align: [...table.align],
  }
}

/** Props of {@link TableEditor}: the grid to start from, and where results go. */
export interface TableEditorProps {
  cell?: { row: number; column: number }
  /** The grid the dialog opens with. Copied into local state on mount. */
  draft: TableDraft
  /** Receives the serialized table; the host splices it into the body. */
  onApply: (markdown: string) => void
  /** Closes without touching the field. */
  onClose: () => void
  /** true when the grid came from the body and will replace its lines there. */
  replacing?: boolean
}

const ALIGN_OPTIONS: Array<{ value: TableAlign; label: string }> = [
  { value: null, label: '默认' },
  { value: 'left', label: '左' },
  { value: 'center', label: '中' },
  { value: 'right', label: '右' },
]

/** Keep keyboard navigation inside the scrollable grid, clear of the sticky header. */
function revealCell(input: HTMLInputElement) {
  const grid = input.closest<HTMLElement>('.fl-grid-scroll')!
  const bounds = grid.getBoundingClientRect()
  const rect = input.getBoundingClientRect()
  const header = grid.querySelector('thead')!.getBoundingClientRect()
  const top = bounds.top + grid.clientTop
  const left = bounds.left + grid.clientLeft
  const visibleTop = input.dataset.r === '-1' ? top : Math.max(top, header.bottom)
  if (rect.top < visibleTop) grid.scrollTop += rect.top - visibleTop
  else if (rect.bottom > top + grid.clientHeight) grid.scrollTop += rect.bottom - top - grid.clientHeight
  if (rect.left < left) grid.scrollLeft += rect.left - left
  else if (rect.right > left + grid.clientWidth) grid.scrollLeft += rect.right - left - grid.clientWidth
}

function focusCell(dialog: HTMLElement, row: number, column: number) {
  const input = dialog.querySelector<HTMLInputElement>('input[data-r="' + row + '"][data-c="' + column + '"]')
  if (!input) return
  input.focus({ preventScroll: true })
  input.select()
}

/**
 * The grid dialog itself.
 * @param props - the draft grid, an apply callback and a close callback.
 * @returns the dialog element.
 */
export function TableEditor({ draft, onApply, onClose, replacing = false, cell }: TableEditorProps): React.ReactElement {
  const [head, setHead] = useState<string[]>(draft.head)
  const [rows, setRows] = useState<string[][]>(draft.rows)
  const [align, setAlign] = useState<TableAlign[]>(draft.align)
  const [widths, setWidths] = useState<number[]>([])
  const [message, setMessage] = useState('')
  const [expanded, setExpanded] = useState(false)
  const overlay = useRef<HTMLDialogElement>(null)
  const active = useRef<HTMLInputElement | null>(null)
  const initial = useRef(cell)
  useLayoutEffect(() => {
    const dialog = overlay.current!
    const viewport = window.visualViewport
    const resize = () => {
      // Mobile browsers can shrink only the visual viewport for the keyboard.
      const fit = viewport?.scale === 1
      dialog.style.height = fit ? viewport.height + 'px' : ''
      dialog.style.top = fit ? viewport.offsetTop + 'px' : ''
      if (active.current && document.activeElement === active.current) revealCell(active.current)
    }
    resize()
    dialog.showModal()
    focusCell(dialog, (initial.current?.row ?? 0) - 1, initial.current?.column ?? 0)
    viewport?.addEventListener('resize', resize)
    viewport?.addEventListener('scroll', resize)
    return () => {
      viewport?.removeEventListener('resize', resize)
      viewport?.removeEventListener('scroll', resize)
      dialog.close()
    }
  }, [])

  const toggleSize = () => {
    setExpanded(value => !value)
    const input = active.current
    if (input) requestAnimationFrame(() => {
      if (!input.isConnected) return
      input.focus({ preventScroll: true })
      revealCell(input)
    })
  }
  const focusAdded = useCallback((row: number, column: number) => {
    requestAnimationFrame(() => {
      if (overlay.current) focusCell(overlay.current, row, column)
    })
  }, [])

  const pasteGrid = (e: React.ClipboardEvent<HTMLTableElement>) => {
    const input = e.target
    if (!(input instanceof HTMLInputElement)) return
    const grid = sheetRows(e.clipboardData.getData('text/plain'))
    if (!grid) return
    e.preventDefault()
    const top = Number(input.dataset.r) + 1
    const left = Number(input.dataset.c)
    const size = Math.max(head.length, left + grid[0]!.length)
    const old = [head, ...rows]
    const height = Math.max(old.length, top + grid.length)
    if (size * height > 10000) { setMessage('表格过大，请分批粘贴。'); return }
    const result = Array.from({ length: height }, (_, i) =>
      Array.from({ length: size }, (_, j) => grid[i - top]?.[j - left]?.replace(/\n/g, ' ') ?? old[i]?.[j] ?? ''))
    setHead(result[0]!)
    setRows(result.slice(1))
    setAlign(Array.from({ length: size }, (_, i) => align[i] ?? null))
    setMessage(`已填入 ${grid.length} 行 × ${grid[0]!.length} 列，确认后写入正文。`)
  }
  const [ordering, setOrdering] = useState({ column: -1, ascending: false })
  const sort = (column: number) => {
    const ascending = ordering.column !== column || !ordering.ascending
    const collator = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' })
    setRows(rows => rows.slice().sort((a, b) => {
      const x = a[column]?.trim() ?? ''
      const y = b[column]?.trim() ?? ''
      if (!x || !y) return Number(!x) - Number(!y)
      return collator.compare(x, y) * (ascending ? 1 : -1)
    }))
    setOrdering({ column, ascending })
  }

  // Release the modal before the host focuses the textarea and records the
  // replacement in its native undo history.
  const cancel = useCallback(() => {
    overlay.current?.close()
    onClose()
  }, [onClose])

  const apply = useCallback((): void => {
    overlay.current?.close()
    onApply(stringifyTable(head, rows, align))
  }, [head, rows, align, onApply])

  const setCell = useCallback((rowIndex: number, column: number, value: string): void => {
    setRows((current) =>
      current.map((row, index) =>
        index === rowIndex ? row.map((cell, at) => (at === column ? value : cell)) : row,
      ),
    )
  }, [])

  const setHeadCell = useCallback((column: number, value: string): void => {
    setHead((current) => current.map((cell, at) => (at === column ? value : cell)))
  }, [])

  const setColumnAlign = useCallback((column: number, value: TableAlign): void => {
    setAlign((current) => current.map((one, at) => (at === column ? value : one)))
  }, [])

  const addRow = useCallback((): void => {
    setRows((current) => [...current, head.map(() => '')])
  }, [head])

  const removeRow = useCallback((rowIndex: number): void => {
    setRows((current) => current.filter((_, index) => index !== rowIndex))
  }, [])

  const addColumn = useCallback((): void => {
    setHead((current) => [...current, ''])
    setAlign((current) => [...current, null])
    setRows((current) => current.map((row) => [...row, '']))
  }, [])

  const removeColumn = useCallback((column: number): void => {
    if (head.length <= 1) return
    setHead((current) => current.filter((_, at) => at !== column))
    setWidths(current => current.filter((_, at) => at !== column))
    setAlign((current) => current.filter((_, at) => at !== column))
    setRows((current) => current.map((row) => row.filter((_, at) => at !== column)))
  }, [head.length])

  // Move between cells without tabbing through sort, alignment and delete
  // controls. At the grid edges, leave Tab to the browser to avoid trapping focus.
  const onKeyDown = useCallback(
    (event: KeyboardEvent<HTMLDivElement>): void => {
      event.stopPropagation()
      if (event.nativeEvent.isComposing || event.keyCode === 229) return
      if (event.key === 'Escape') {
        event.preventDefault()
        cancel()
        return
      }
      if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
        event.preventDefault()
        apply()
        return
      }
      if (event.altKey || event.metaKey || event.ctrlKey || !['Tab', 'Enter', 'F2'].includes(event.key)) return
      const input = event.target
      if (!(input instanceof HTMLInputElement) || input.dataset.r === undefined || input.dataset.c === undefined) return
      // Tab skips the auxiliary controls. Keep them keyboard-accessible
      // from any cell without requiring a trip through the entire grid.
      if (event.key === 'F2') {
        event.preventDefault()
        const tools = input.closest('th') ?? input.closest('tr')
        tools?.querySelector<HTMLButtonElement>('button')?.focus()
        return
      }
      const dialog = event.currentTarget
      const step = event.shiftKey ? -1 : 1
      const tab = event.key === 'Tab'
      const index = (Number(input.dataset.r) + 1) * head.length + Number(input.dataset.c) + step * (tab ? 1 : head.length)
      const row = Math.floor(index / head.length) - 1
      const column = index % head.length
      if (index < 0 || (tab && row >= rows.length)) return
      event.preventDefault()
      if (row < rows.length) focusCell(dialog, row, column)
      else {
        addRow()
        focusAdded(row, column)
      }
    },
    [apply, cancel, addRow, focusAdded, head.length, rows.length],
  )

  return (
    <dialog ref={overlay} className="fl-modal-overlay" data-table={expanded ? 'expanded' : 'normal'}
      aria-label="表格编辑" onCancel={event => { event.preventDefault(); cancel() }}
      onClick={event => {
        event.stopPropagation()
        if (event.target === event.currentTarget) cancel()
      }}>
      <div className="fl-modal fl-table-modal" onKeyDown={onKeyDown}
        style={{ '--table-width': Math.min(1440, Math.max(860, 80 + head.length * 170)) + 'px' } as React.CSSProperties}>
        <header className="fl-modal-head">
          <span className="fl-modal-title">{replacing ? '编辑表格' : '插入表格'}</span>
          <span>{rows.length} 行 × {head.length} 列</span>
          <button type="button" className="fl-button fl-button-ghost" onClick={toggleSize}
            title={expanded ? '还原窗口' : '最大化表格'}>
            <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
              <path d={expanded ? 'M1 5h4V1m6 0v4h4m0 6h-4v4m-6 0v-4H1' : 'M2 6V2h4m4 0h4v4m0 4v4h-4m-4 0H2v-4'} />
            </svg>
            {expanded ? '还原' : '最大化'}
          </button>
          <button type="button" className="fl-modal-close" aria-label="关闭" onClick={cancel}>
            ×
          </button>
        </header>

        <div className="fl-grid-scroll" onFocus={event => {
          if (event.target instanceof HTMLInputElement) {
            active.current = event.target
            revealCell(event.target)
          }
        }}>
        <table className="fl-table-grid" onPaste={pasteGrid} style={{ minWidth: head.reduce((sum, _, i) => sum + (widths[i] ?? 126), 35) }}>
          <thead>
            <tr>
              {head.map((heading, column) => (
                <th key={column} style={{ width: widths[column] }}>
                  <span className="fl-col-width" title="拖动调整编辑列宽，双击还原" onDoubleClick={() => setWidths([])}
                    onPointerDown={e => {
                      e.preventDefault()
                      const bar = e.currentTarget
                      const start = e.clientX
                      const sizes = Array.from(bar.closest('tr')!.querySelectorAll('th:not(.fl-table-gutter)'), th => th.getBoundingClientRect().width)
                      bar.setPointerCapture(e.pointerId)
                      bar.onpointermove = event => {
                        const next = sizes.slice()
                        next[column] = Math.min(600, Math.max(116, sizes[column]! + event.clientX - start))
                        setWidths(next)
                      }
                      bar.onlostpointercapture = () => { bar.onpointermove = null; bar.onlostpointercapture = null }
                    }} />
                  <input
                    className="fl-table-cell"
                    title={heading}
                    data-r={-1} data-c={column}
                    value={heading}
                    placeholder={`列${column + 1}`}
                    aria-label={`第 ${column + 1} 列表头`}
                    onChange={(event) => setHeadCell(column, event.target.value)}
                  />
                  <span className="fl-table-coltools">
                    <button type="button" className="fl-table-x" onClick={() => sort(column)}
                      title="按本列排序" aria-label={`按第 ${column + 1} 列排序`}>
                      {ordering.column === column ? ordering.ascending ? '↑' : '↓' : '↕'}
                    </button>
                    <select
                      value={align[column] ?? ''}
                      aria-label={`第 ${column + 1} 列对齐`}
                      onChange={(event) =>
                        setColumnAlign(
                          column,
                          (ALIGN_OPTIONS.find((option) => option.value === event.target.value)?.value ??
                            null),
                        )
                      }
                    >
                      {ALIGN_OPTIONS.map((option) => (
                        <option key={option.label} value={option.value ?? ''}>
                          {option.label}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      className="fl-table-x"
                      title="删除本列"
                      aria-label={`删除第 ${column + 1} 列`}
                      disabled={head.length <= 1}
                      onClick={() => removeColumn(column)}
                    >
                      ×
                    </button>
                  </span>
                </th>
              ))}
              <th className="fl-table-gutter" aria-hidden="true" />
            </tr>
          </thead>
          <tbody>
            {rows.map((row, rowIndex) => (
              <tr key={rowIndex}>
                {head.map((_, column) => (
                  <td key={column}>
                    <input
                      className="fl-table-cell"
                      title={row[column]}
                      value={row[column] ?? ''}
                      data-table-cell=""
                      data-r={rowIndex}
                      data-c={column}
                      aria-label={`第 ${rowIndex + 1} 行第 ${column + 1} 列`}
                      onChange={(event) => setCell(rowIndex, column, event.target.value)}
                    />
                  </td>
                ))}
                <td className="fl-table-gutter">
                  <button
                    type="button"
                    className="fl-table-x"
                    title="删除本行"
                    aria-label={`删除第 ${rowIndex + 1} 行`}
                    onClick={() => removeRow(rowIndex)}
                  >
                    ×
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
        <small role="status" data-hint={!message}>{message || 'Tab 横移 · Enter 下移 · Shift 反向 · F2 行列操作 · 拖动表头边缘调整列宽 · 支持粘贴 Excel 数据'}</small>

        <footer className="fl-table-foot">
          <span className="fl-table-adds">
            <button type="button" className="fl-table-add" onClick={() => { addColumn(); focusAdded(-1, head.length) }}>
              ＋ 加一列
            </button>
            <button type="button" className="fl-table-add" onClick={() => { addRow(); focusAdded(rows.length, 0) }}>
              ＋ 加一行
            </button>
          </span>
          <span className="fl-table-actions">
            <button type="button" className="fl-button fl-button-ghost" onClick={cancel}>
              取消
            </button>
            <button type="button" className="fl-button fl-button-primary" onClick={apply}>
              {replacing ? '替换表格' : '插入表格'}
            </button>
          </span>
        </footer>
      </div>
    </dialog>
  )
}

/** One open dialog: the grid on it, and the span it writes back to. */
export interface TableToolDialog {
  cell?: TableEditorProps['cell']
  draft: TableDraft
  /** null when the grid will be inserted at the caret instead of replacing a table. */
  range: TableRange | null
}

/**
 * The table tool bound to one textarea: context-aware open, grid dialog state,
 * and the splice back into the field.
 *
 * Sharing the same `(getEl, commit)` contract as the format tools keeps both
 * hosts (capture box and memo editor) on one wiring.
 * @param getEl - the live textarea, or null when unmounted.
 * @param commit - receives the next value and caret; the host applies them.
 * @returns the dialog state and its three actions.
 */
export function useTableTool(
  getEl: () => HTMLTextAreaElement | null,
  commit: (next: string, caret: number) => void,
): {
  dialog: TableToolDialog | null
  openTable: () => void
  editCell: (offset: number, row: number, column: number) => void
  applyTable: (markdown: string) => void
  closeTable: () => void
} {
  // Closing a native dialog can reset the underlying textarea's selection
  // before the apply/cancel handler reads it.
  type SourceSelection = Pick<HTMLTextAreaElement, 'selectionStart' | 'selectionEnd' | 'selectionDirection' | 'scrollTop'>
  const [dialog, setDialog] = useState<(TableToolDialog & SourceSelection) | null>(null)

  const open = useCallback((offset?: number, cell?: TableEditorProps['cell']): void => {
    const el = getEl()
    if (!el) return
    const value = el.value
    const caret = offset ?? el.selectionStart
    const range = tableRangeAt(value, caret)
    if (cell && range === null) {
      el.focus()
      el.setSelectionRange(caret, caret)
      return
    }
    const { selectionStart, selectionEnd, selectionDirection, scrollTop } = el
    setDialog({
      draft: range === null ? blankTableDraft() : tableDraftAt(value, range),
      range, cell, selectionStart, selectionEnd, selectionDirection, scrollTop,
    })
  }, [getEl])

  const restoreSource = useCallback(() => {
    const el = getEl()
    if (!el || !dialog) return null
    el.focus({ preventScroll: true })
    el.setSelectionRange(dialog.selectionStart, dialog.selectionEnd, dialog.selectionDirection)
    el.scrollTop = dialog.scrollTop
    return el
  }, [dialog, getEl])

  const closeTable = useCallback((): void => {
    restoreSource()
    setDialog(null)
  }, [restoreSource])

  const applyTable = useCallback(
    (markdown: string): void => {
      const el = restoreSource()
      if (!el || dialog === null) return
      const value = el.value
      if (dialog.range !== null) {
        // Replace the table's whole line span; the caret lands after the
        // inserted lines, on the line break that follows them.
        const lines = value.split('\n')
        const prefix = lines.slice(0, dialog.range.startLine).join('\n')
        const next = [
          ...lines.slice(0, dialog.range.startLine),
          markdown,
          ...lines.slice(dialog.range.endLine + 1),
        ].join('\n')
        commit(next, prefix.length + (dialog.range.startLine > 0 ? 1 : 0) + markdown.length)
      } else {
        // An insertion replaces the selection, as every insert does — but a
        // table is a run of whole lines, so it always lands on its own lines:
        // a newline is added between the table and whatever prose surrounds
        // the caret, or the header row would glue itself to that prose and the
        // source would stop parsing as a table at all.
        const { selectionStart: start, selectionEnd: end } = dialog
        const before = value.slice(0, start)
        const after = value.slice(end)
        const lead = before.length > 0 && !before.endsWith('\n') ? '\n' : ''
        const tail = after.length > 0 && !after.startsWith('\n') ? '\n' : ''
        commit(before + lead + markdown + tail + after, before.length + lead.length + markdown.length)
      }
      setDialog(null)
    },
    [dialog, restoreSource, commit],
  )

  return { dialog, openTable: () => open(), editCell: (at, row, column) => open(at, { row, column }), applyTable, closeTable }
}
