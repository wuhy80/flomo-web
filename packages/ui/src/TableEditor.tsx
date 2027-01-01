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
import { useCallback, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'

import { parseBlocks, stringifyTable, tableRangeAt } from '@flomo/core'
import type { TableAlign, TableRange } from '@flomo/core'
import { address, bounds, hasFormula, letter, tableResults, type Cell } from './table-grid.ts'
import { clipboardGrid, gridHistory, moveGrid, putGrid, regionText, series, setRegion, type Grid } from './table-grid-edit.ts'
import { TABLE_GRID_CSS } from './table-grid-style.ts'
import { ShareFragment } from './ShareFragment.tsx'
import type { MarkdownBodyProps } from './MarkdownBody.tsx'
import { sortTable, type SortKey } from './table-data.ts'
import { deferredView } from './deferredView.tsx'

const TableData = deferredView(() => import('./TableData.tsx'), module => module.TableData, '表格数据')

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
  readImage?: MarkdownBodyProps['readImage']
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


const origin = { row: 0, column: 0 }
const sameCell = (a: Cell | undefined, b: Cell) => a?.row === b.row && a.column === b.column
function revealCell(input: HTMLInputElement) {
  const grid = input.closest<HTMLElement>('.fl-grid-scroll')
  if (!grid) return
  const bounds = grid.getBoundingClientRect()
  const rect = input.getBoundingClientRect()
  const header = grid.querySelector('thead')?.getBoundingClientRect()
  const top = bounds.top + grid.clientTop
  const left = bounds.left + grid.clientLeft
  const visibleTop = input.dataset.r === '-1' || !header ? top : Math.max(top, header.bottom)
  if (rect.top < visibleTop) grid.scrollTop += rect.top - visibleTop
  else if (rect.bottom > top + grid.clientHeight) grid.scrollTop += rect.bottom - top - grid.clientHeight
  if (rect.left < left) grid.scrollLeft += rect.left - left
  else if (rect.right > left + grid.clientWidth) grid.scrollLeft += rect.right - left - grid.clientWidth
}
const clamp = (cell: Cell, grid: Grid) => ({
  row: Math.max(0, Math.min(grid.cells.length - 1, cell.row)),
  column: Math.max(0, Math.min(grid.align.length - 1, cell.column)),
})

export function TableEditor({ draft, onApply, onClose, replacing = false, cell = origin, readImage }: TableEditorProps): React.ReactElement {
  const [history, dispatch] = useReducer(gridHistory, {
    now: { grid: { cells: [draft.head, ...draft.rows], align: draft.align, widths: [] }, cursor: cell },
    past: [], future: [],
  })
  const grid = history.now.grid
  const { cells, widths, align } = grid
  const head = cells[0]!
  const [rows, results, formulas] = useMemo(() => {
    const body = cells.slice(1)
    return [body, tableResults(cells[0]!, body), hasFormula(body)] as const
  }, [cells])
  const table = useRef<HTMLTableElement>(null)
  const [message, setMessage] = useState('')
  const [ordering, setOrdering] = useState<SortKey[]>([])
  const [dataOpen, setDataOpen] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const overlay = useRef<HTMLDialogElement>(null)
  const active = useRef<HTMLInputElement | null>(null)
  const initial = useRef(cell)
  const [multi, setMulti] = useState(false)
  const [editing, setEditing] = useState<Cell>()
  const [start, setStart] = useState(cell)
  const [end, setEnd] = useState(cell)
  const range = bounds(start, end)
  const multiple = !sameCell(start, end)
  const single = (at: Cell) => { setStart(at); setEnd(at); setMulti(false) }
  const focus = (at: Cell, next = grid) => {
    const cursor = clamp(at, next)
    single(cursor)
    const selectInput = () => {
      const input = table.current?.querySelector<HTMLInputElement>(
        'input[data-r="' + (cursor.row - 1) + '"][data-c="' + cursor.column + '"]')
      input?.focus({ preventScroll: true })
      input?.select()
      if (input) revealCell(input)
    }
    // Keyboard navigation must move focus before the next key event.
    // Adding or restoring a cell needs the next grid to mount first.
    if (next === grid) selectInput()
    else requestAnimationFrame(selectInput)
  }
  const markdown = useMemo(() => stringifyTable(head, rows, align), [head, rows, align])
  const apply = () => {
    if (overlay.current?.open) overlay.current.close()
    onApply(markdown)
  }
  const change = (next: Grid, cursor: Cell = start, typing = false) => {
    dispatch({ type: 'edit', grid: next, cursor, typing })
    setMessage('')
    setOrdering([])
  }
  const restore = (type: 'undo' | 'redo') => {
    const target = (type === 'undo' ? history.past : history.future).at(-1)
    if (!target) return
    dispatch({ type })
    focus(type === 'undo' ? target.cursor : history.now.cursor, target.grid)
    setOrdering([])
    setMessage(type === 'undo' ? '已撤销。' : '已重做。')
  }
  const setColumnAlign = (column: number, value: TableAlign) =>
    change({ ...grid, align: align.map((a, i) => i === column ? value : a) })
  const add = (axis: keyof Cell) => {
    const column = axis === 'column'
    const next = putGrid(grid, column ? 0 : cells.length, column ? head.length : 0, [['']])
    if (!next) return setMessage('表格超过 10,000 个单元格，请拆分后再编辑。')
    change(next)
    focus(column ? { row: start.row, column: head.length } : { row: cells.length, column: start.column }, next)
  }
  const move = (axis: keyof Cell, from: number, to?: number) => {
    const next = moveGrid(grid, axis, from, to)
    if (next === grid) return
    change(next)
    focus({ ...start, [axis]: to ?? from }, next)
    if (formulas) setMessage('已更新公式引用。如出现 #REF!，请检查被删除的行列或撤销。')
  }

  const sort = (keys: SortKey[]) => {
    const sorted = sortTable(rows, keys)
    if (!sorted) return
    change({ ...grid, cells: [head, ...sorted] })
    single(start)
    setOrdering(keys)
    setMessage('已按 ' + keys.map(k => letter(k.column) + (k.ascending ? ' 升序' : ' 降序')).join('、') + ' 排序。')
  }

  const clear = () => {
    change(setRegion(grid, range, () => ''))
    setMessage('已清空 ' + address(range) + '。')
  }
  const pasteGrid = (e: React.ClipboardEvent<HTMLTableElement>) => {
    if (!(e.target instanceof HTMLInputElement)) return
    const text = e.clipboardData.getData('text/plain')
    if (!text) return
    const data = clipboardGrid(text)
    if (!data && !multiple && !/[\t\n]/.test(text.trimEnd())) return
    e.preventDefault()
    if (!data && /[\t\n]/.test(text.trimEnd())) return setMessage('无法读取表格，请检查行列或分批粘贴。')
    const { top, left } = range
    const next = data ? putGrid(grid, top, left, data) : setRegion(grid, range, () => text.trimEnd())
    if (!next) return setMessage('表格过大，请分批粘贴。')
    change(next)
    if (data) {
      setStart({ row: top, column: left })
      setEnd({ row: top + data.length - 1, column: left + data[0]!.length - 1 })
      setMessage(`已填入 ${data.length} 行 × ${data[0]!.length} 列，确认后写入正文。`)
    }
  }
  const copyGrid = (e: React.ClipboardEvent<HTMLTableElement>) => {
    if (!(e.target instanceof HTMLInputElement)) return
    if (!multiple && e.target.selectionStart !== e.target.selectionEnd) return
    e.preventDefault()
    e.clipboardData.setData('text/plain', regionText(cells, range))
    if (e.type === 'cut') clear()
    else setMessage('已复制 ' + address(range) + '。')
  }
  const extend = (bottom: number) => {
    if (bottom <= range.top) return
    const area = { ...range, bottom }
    change(setRegion(grid, area, (r, c) => r === range.top ? cells[r]![c]! : series(cells[range.top]![c]!, r - range.top)))
    setEnd({ row: bottom, column: range.right })
    setStart({ row: range.top, column: range.left })
    setMessage('已向下填充 ' + address(area) + '。')
  }
  const aggregate = (fn: string) => {
    if (!fn) return
    const { top, bottom, left, right } = range
    // A single cell aggregates what is above it. For a range, append the
    // formulas below, without overwriting an existing data row.
    if (!multiple && (top < 2 || cells[top]![left]!.trim())) {
      return setMessage('请选中数据范围，或点数据下方的空白格再选择公式。')
    }
    const target = multiple && cells[bottom + 1]?.slice(left, right + 1).some(Boolean) ? cells.length : multiple ? bottom + 1 : top
    const entries = Array.from({ length: right - left + 1 }, (_, i) => {
      const region = { left: left + i, right: left + i, top: multiple ? top : 1, bottom: multiple ? bottom : top - 1 }
      return '=' + fn + '(' + address(region) + ')'
    })
    const next = putGrid(grid, target, left, [entries])
    if (!next) return setMessage('表格过大，请拆分后再操作。')
    change(next)
    if (document.activeElement instanceof HTMLElement && table.current?.contains(document.activeElement)) document.activeElement.blur()
    single({ row: target, column: left })
    setMessage('已插入 ' + (entries.length > 2 ? entries.length + ' 个公式' : entries.join('、')) + '。点结果可修改公式。')
  }
  const [drop, setDrop] = useState<{ axis: keyof Cell; index: number }>()
  useLayoutEffect(() => {
    const dialog = overlay.current
    if (!dialog) return
    const viewport = window.visualViewport
    const resize = () => {
      const fit = viewport?.scale === 1
      dialog.style.height = fit ? viewport.height + 'px' : ''
      dialog.style.top = fit ? viewport.offsetTop + 'px' : ''
      if (active.current && document.activeElement === active.current) revealCell(active.current)
    }
    resize()
    if (!dialog.open) dialog.showModal()
    const input = dialog.querySelector<HTMLInputElement>(
      'input[data-r="' + ((initial.current?.row ?? 0) - 1) + '"][data-c="' + (initial.current?.column ?? 0) + '"]')
    input?.focus({ preventScroll: true })
    input?.select()
    if (input) revealCell(input)
    viewport?.addEventListener('resize', resize)
    viewport?.addEventListener('scroll', resize)
    return () => {
      viewport?.removeEventListener('resize', resize)
      viewport?.removeEventListener('scroll', resize)
      if (dialog.open) dialog.close()
    }
  }, [])
  const cancel = () => {
    if (overlay.current?.open) overlay.current.close()
    onClose()
  }
  const toggleSize = () => {
    setExpanded(value => !value)
    const input = active.current
    if (input) requestAnimationFrame(() => {
      if (!input.isConnected) return
      input.focus({ preventScroll: true })
      revealCell(input)
    })
  }
  const drag = (event: React.PointerEvent, action: keyof Cell | 'fill', from: number) => {
    event.preventDefault()
    const el = event.currentTarget as HTMLElement
    const axis = action === 'fill' ? 'row' : action
    el.setPointerCapture(event.pointerId)
    let target = from
    el.onpointermove = e => {
      const under = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('[data-' + axis + ']')
      if (!under || !table.current?.contains(under)) return
      const index = Number(under.dataset[axis])
      if (index === target || (axis === 'row' && index < 1)) return
      target = index
      setDrop({ axis, index })
    }
    el.onpointerup = () => {
      if (action === 'fill') { if (target > from) extend(target) }
      else move(action, from, target)
    }
    el.onlostpointercapture = () => {
      setDrop(undefined)
      el.onpointerup = el.onpointermove = el.onlostpointercapture = null
    }
  }
  const handle = (axis: keyof Cell, index: number) => <span data-axis={axis}
    title={axis === 'row' ? '拖动调整行序' : '拖动调整列序'}
    onPointerDown={e => drag(e, axis, index)}>{axis === 'row' ? index + 1 : letter(index)}</span>
  const selection = (at: Cell) => ({
    'data-column': at.column,
    'data-region': at.row >= range.top && at.row <= range.bottom && at.column >= range.left && at.column <= range.right,
    'data-drop': drop?.axis === 'column' && drop.index === at.column,
    onMouseDown: (e: React.MouseEvent) => {
      if (!(e.target instanceof HTMLInputElement) || e.button !== 0) return
      setMessage('')
      if (e.shiftKey || multi) {
        e.preventDefault()
        table.current?.querySelector<HTMLInputElement>('input[data-r="' + (start.row - 1) + '"][data-c="' + start.column + '"]')?.focus()
        setEnd(at)
      } else single(at)
    },
    onMouseEnter: (e: React.MouseEvent) => {
      if (e.buttons === 1 && !drop && table.current?.contains(document.activeElement)) setEnd(at)
    },
  })
  const inputProps = (at: Cell) => {
    const { row, column } = at
    const source = cells[row]![column]!
    const shown = row ? results[row - 1]![column]! : source
    const computed = shown !== source && !sameCell(editing, at)
    return {
      className: 'fl-table-cell',
      autoFocus: sameCell(at, cell),
      'data-r': row - 1,
      'data-c': column,
      'data-computed': computed,
      value: computed ? shown : source,
      title: shown !== source ? source : undefined,
      onFocus: () => { setEditing(at); if (!sameCell(at, start)) single(at) },
      onBlur: () => { setEditing(undefined); dispatch({ type: 'leave' }) },
      onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
        single(at)
        change(setRegion(grid, bounds(at, at), () => e.target.value), at, true)
      },
    }
  }

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return
    event.stopPropagation()
    const ctrl = event.metaKey || event.ctrlKey
    if (ctrl && ['z', 'y'].includes(event.key.toLowerCase())) {
      event.preventDefault()
      restore(event.shiftKey || event.key.toLowerCase() === 'y' ? 'redo' : 'undo')
      return
    }
    if (event.key === 'Escape') {
      event.preventDefault()
      if (multiple || multi) single(start)
      else cancel()
      return
    }
    if (ctrl && event.key === 'Enter') {
      event.preventDefault()
      apply()
      return
    }
    const input = event.target
    if (!(input instanceof HTMLInputElement) || input.dataset.r === undefined || input.dataset.c === undefined) return
    if (multiple && ['Delete', 'Backspace'].includes(event.key)) {
      event.preventDefault()
      clear()
      return
    }
    if (event.shiftKey && event.key.startsWith('Arrow') && !ctrl && !event.altKey) {
      event.preventDefault()
      const step = event.key === 'ArrowUp' || event.key === 'ArrowLeft' ? -1 : 1
      const axis = event.key === 'ArrowUp' || event.key === 'ArrowDown' ? 'row' : 'column'
      const cursor = clamp({ ...end, [axis]: end[axis] + step }, grid)
      setEnd(cursor)
      table.current?.querySelector<HTMLInputElement>('input[data-r="' + (cursor.row - 1) + '"][data-c="' + cursor.column + '"]')
        ?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
      return
    }
    if (event.altKey || ctrl || !['Tab', 'Enter', 'F2'].includes(event.key)) return
    if (event.key === 'F2') {
      event.preventDefault()
      const tools = input.closest('th') ?? input.closest('tr')
      tools?.querySelector<HTMLElement>('button:not(:disabled),select')?.focus()
      return
    }
    const step = event.shiftKey ? -1 : 1
    const tab = event.key === 'Tab'
    const index = (Number(input.dataset.r) + 1) * head.length + Number(input.dataset.c) + step * (tab ? 1 : head.length)
    const row = Math.floor(index / head.length)
    if (index < 0 || (tab && row >= cells.length)) return
    event.preventDefault()
    if (row < cells.length) focus({ row, column: index % head.length })
    else add('row')
  }
  return (
    <dialog ref={overlay} className="fl-modal-overlay" data-table={expanded ? 'expanded' : 'normal'} aria-label="表格编辑"
      onCancel={event => { event.preventDefault(); cancel() }}
      onClick={event => { event.stopPropagation(); if (event.target === event.currentTarget) cancel() }}>
      <div className="fl-modal fl-table-modal" data-expanded={expanded}
        onClick={e => e.stopPropagation()} onKeyDown={onKeyDown}
        style={{ '--table-width': Math.min(1440, Math.max(860, 80 + head.length * 170)) + 'px' } as React.CSSProperties}>
        <style>{TABLE_GRID_CSS}</style>
        <header className="fl-modal-head">
          <span className="fl-modal-title">{replacing ? '编辑表格' : '插入表格'}</span>
          <span>{rows.length} 行 × {head.length} 列</span>
          <small>{address(range)}</small>
          <div data-grid-toolbar="">
            <button type="button" disabled={!history.past.length} onClick={() => restore('undo')}>撤销</button>
            <button type="button" disabled={!history.future.length} onClick={() => restore('redo')}>重做</button>
            <button type="button" aria-pressed={expanded} onClick={toggleSize} title={expanded ? '还原窗口' : '最大化表格'}>{expanded ? '还原' : '最大化'}</button>
          </div>
          <button type="button" className="fl-modal-close" aria-label="关闭" onClick={cancel}>×</button>
        </header>
        <div data-grid-toolbar="" role="group" aria-label="选区操作">
          <button type="button" aria-pressed={multi} onClick={() => {
            if (multi) single(start)
            else setMulti(true)
            setMessage('')
          }}>多选</button>
          <button type="button" onClick={async () => {
            try {
              await navigator.clipboard.writeText(regionText(cells, range))
              setMessage('已复制 ' + address(range) + '。')
            } catch { setMessage('无法访问剪贴板，请使用系统复制快捷键。') }
          }}>复制</button>
          <button type="button" onClick={clear}>清空</button>
          <button type="button" onClick={() => extend(range.bottom)} disabled={range.bottom <= range.top}
            title="从选区首行向下填充数字、日期、星期、月份或复制内容">向下填充</button>
          <select aria-label="插入公式" value="" onChange={e => aggregate(e.target.value)}>
            <option disabled value="">公式</option>
            <option value="SUM">求和</option><option value="COUNT">计数</option>
            <option value="AVERAGE">平均值</option><option value="MIN">最小值</option><option value="MAX">最大值</option>
          </select>
          <button type="button" aria-haspopup="dialog" onClick={() => setDataOpen(true)}>筛选 / 排序 / CSV</button>
          <ShareFragment content={markdown} label="表格分享为图片" readImage={readImage} compact />
        </div>
        {dataOpen && <TableData head={head} results={results} formulas={formulas} order={ordering}
          close={() => setDataOpen(false)} sort={sort} locate={(row, column) => focus({ row, column })}
          load={cells => {
            const next = { cells, align: cells[0]!.map(() => null), widths: [] }
            change(next)
            focus(origin, next)
            setMessage('已导入 CSV。可撤销，确认后写入正文。')
          }} />}
        <div className="fl-grid-scroll" onFocus={event => {
          if (event.target instanceof HTMLInputElement) {
            active.current = event.target
            revealCell(event.target)
          }
        }}>
        <table ref={table} className="fl-table-grid" onPaste={pasteGrid} onCopy={copyGrid} onCut={copyGrid}
          style={{ minWidth: head.reduce((sum, _, i) => sum + (widths[i] ?? 126), 64) }}>
          <thead>
            <tr data-row={0}>
              <th className="fl-table-gutter" aria-hidden="true"><span data-axis="">1</span></th>
              {head.map((_, column) => (
                <th key={column} {...selection({ row: 0, column })} style={{ width: widths[column] }}>
                  {handle('column', column)}
                  <span className="fl-col-width" title="拖动调整编辑列宽，双击还原" onDoubleClick={() => change({ ...grid, widths: [] })}
                    onPointerDown={e => {
                      e.preventDefault()
                      const bar = e.currentTarget
                      const start = e.clientX
                      const sizes = Array.from(bar.closest('tr')!.querySelectorAll('th:not(.fl-table-gutter)'), th => th.getBoundingClientRect().width)
                      bar.setPointerCapture(e.pointerId)
                      let next = sizes
                      const th = bar.closest('th')!
                      const original = th.style.width
                      bar.onpointermove = event => {
                        next = sizes.slice()
                        next[column] = Math.min(600, Math.max(116, sizes[column]! + event.clientX - start))
                        th.style.width = next[column] + 'px'
                      }
                      bar.onlostpointercapture = () => {
                        bar.onpointermove = bar.onlostpointercapture = null
                        th.style.width = original
                        if (next !== sizes) change({ ...grid, widths: next })
                      }
                    }} />
                  <input {...inputProps({ row: 0, column })} placeholder={'列' + (column + 1)} aria-label={'第 ' + (column + 1) + ' 列表头'} />
                  <span className="fl-table-coltools">
                    <button type="button" className="fl-table-x"
                      onClick={() => sort([{ column, ascending: ordering[0]?.column !== column || !ordering[0].ascending }])}
                      disabled={formulas} title={formulas ? '含公式的表格请拖动行号排序' : '按本列排序'} aria-label={`按第 ${column + 1} 列排序`}>
                      {ordering[0]?.column === column ? ordering[0].ascending ? '↑' : '↓' : '↕'}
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
                      onClick={() => move('column', column)}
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
            {rows.map((_, i) => (
              <tr key={i} data-row={i + 1} data-drop={drop?.axis === 'row' && drop.index === i + 1}>
                <td className="fl-table-gutter">{handle('row', i + 1)}</td>
                {head.map((_, column) => (
                  <td key={column} {...selection({ row: i + 1, column })}>
                    <input {...inputProps({ row: i + 1, column })} data-table-cell=""
                      aria-label={'第 ' + (i + 1) + ' 行第 ' + (column + 1) + ' 列'} />
                    {range.bottom === i + 1 && range.right === column && range.bottom < rows.length &&
                      <span data-fill="" title="向下拖动填充" onPointerDown={e => drag(e, 'fill', i + 1)} />}
                  </td>
                ))}
                <td className="fl-table-gutter">
                  <button type="button" className="fl-table-x" title="删除本行" aria-label={'删除第 ' + (i + 1) + ' 行'}
                    onClick={() => move('row', i + 1)}>×</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
        <small role="status" data-grid-hints="">{message || (multi ? '点选结束格，或再次点「多选」退出。' :
          multiple ? '可复制、剪切或清空选区。「向下填充」从选区首行开始，会覆盖下方内容。' :
          formulas ? '点击结果编辑公式。表头是第 1 行，例如 =SUM(B2:B6)。含公式时请拖动行号排序。' :
          '拖动或 Shift + 点击框选，拖动行号或列标排序。Tab 横移，Enter 下移，F2 聚焦行列操作。')}</small>

        <footer className="fl-table-foot">
          <span className="fl-table-adds">
            <button type="button" className="fl-table-add" onClick={() => add('column')}>
              ＋ 加一列
            </button>
            <button type="button" className="fl-table-add" onClick={() => add('row')}>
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
    setDialog({ draft: range === null ? blankTableDraft() : tableDraftAt(value, range), range, cell,
      selectionStart, selectionEnd, selectionDirection, scrollTop })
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
