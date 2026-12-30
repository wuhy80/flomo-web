import { parseBlocks } from '@flomo/core'
import type { TableAlign } from '@flomo/core'
import { sheetRows } from './smart-edit.ts'
import { remapFormula } from './table-grid.ts'
import type { Region, Cell } from './table-grid.ts'

export interface Grid {
  cells: string[][]
  align: TableAlign[]
  widths: number[]
}

export function clipboardGrid(text: string): string[][] | null {
  if (text.length > 250000) return null
  const normalized = text.replace(/\r\n?/g, '\n').replace(/\n$/, '')
  // Avoid asking the Markdown parser to pad an unbounded ragged clipboard.
  if (normalized.includes('|') && normalized.includes('\n')) {
    const lines = normalized.split('\n')
    const pipes = lines.reduce((max, line) => Math.max(max, line.split('|').length - 1), 0)
    if (Math.max(1, pipes - 1) * (lines.length - 1) > 10000) return null
    const blocks = parseBlocks(normalized)
    const table = blocks[0]
    if (blocks.length === 1 && table?.type === 'table') return [table.head, ...table.rows]
  }
  if (normalized.includes('\t')) {
    const rows = sheetRows(text)
    if (rows || !normalized.includes('"')) return rows
    // A single copied column can contain quoted tabs, which the regular TSV
    // detector deliberately rejects when there is no second field.
    if (!normalized.split('\n').every(line => /^(?:"(?:""|[^"])*"|[^"\t]*)$/.test(line))) return null
  }
  // One column copied from a spreadsheet or this editor has no tab separator.
  if (normalized.includes('\n')) {
    const column = normalized.split('\n')
    if (column.length > 10000) return null
    return column.map(source => [source.replace(/^"((?:""|[^"])*)"$/, (_, value: string) => value.replaceAll('""', '"'))])
  }
  return null
}

export function regionText(cells: string[][], range: Region) {
  if (range.top === range.bottom && range.left === range.right) return cells[range.top]![range.left]!
  const field = (s: string) => /["\t\n]/.test(s) || (!s && range.left === range.right) ? '"' + s.replaceAll('"', '""') + '"' : s
  return cells.slice(range.top, range.bottom + 1)
    .map(row => row.slice(range.left, range.right + 1).map(field).join('\t')).join('\n')
}

export function putGrid(grid: Grid, top: number, left: number, rows: string[][]): Grid | null {
  const width = Math.max(grid.align.length, left + rows[0]!.length)
  const height = Math.max(grid.cells.length, top + rows.length)
  if (height * width > 10000) return null
  return {
    ...grid,
    cells: Array.from({ length: height }, (_, i) => Array.from({ length: width }, (_, j) =>
      rows[i - top]?.[j - left]?.replace(/\n/g, ' ') ?? grid.cells[i]?.[j] ?? '')),
    align: Array.from({ length: width }, (_, i) => grid.align[i] ?? null),
    widths: grid.widths.length ? Array.from({ length: width }, (_, i) => grid.widths[i] ?? 126) : [],
  }
}

export function setRegion(grid: Grid, range: Region, value: (row: number, column: number) => string): Grid {
  const cells = grid.cells.slice()
  for (let i = range.top; i <= range.bottom; i++) {
    const row = cells[i]!.slice()
    for (let j = range.left; j <= range.right; j++) row[j] = value(i, j)
    cells[i] = row
  }
  return { ...grid, cells }
}

/** A missing destination means remove. Keep column preferences and formula
 * references attached to the cells they describe. Never reorder the header. */
export function moveGrid(grid: Grid, axis: keyof Cell, from: number, to?: number): Grid {
  if (from === to || (axis === 'row' && (!from || to === 0)) ||
      (axis === 'column' && grid.align.length === 1)) return grid
  const move = <T>(items: T[]) => {
    const next = items.slice()
    const item = next.splice(from, 1)[0]!
    if (to !== undefined) next.splice(to, 0, item)
    return next
  }
  const cells = axis === 'row' ? move(grid.cells) : grid.cells.map(move)
  return {
    cells: cells.map((row, r) => r ? row.map(v => remapFormula(v, axis, from, to)) : row),
    align: axis === 'column' ? move(grid.align) : grid.align,
    widths: axis === 'column' && grid.widths.length ? move(grid.widths) : grid.widths,
  }
}

/** Dates use the UTC calendar so a daylight-saving boundary never skips a day.
 * Ordinary labels and formulas fill by exact copy. */
export function series(source: string, offset: number) {
  const value = source.trim()
  if (/^-?\d+(?:\.\d+)?$/.test(value)) {
    const n = Number(value) + offset
    if (Math.abs(n) > Number.MAX_SAFE_INTEGER) return source
    if (/^0\d+$/.test(value)) return String(n).padStart(value.length, '0')
    return Number.isInteger(n) ? String(n) : String(Number(n.toPrecision(15)))
  }
  if (/^\d{4}-\d\d-\d\d$/.test(value)) {
    const date = new Date(value + 'T00:00:00Z')
    if (!Number.isNaN(+date) && date.toISOString().startsWith(value)) {
      date.setUTCDate(date.getUTCDate() + offset)
      return date.toISOString().split('T')[0]!
    }
  }
  const weekday = /^(星期|周)([一二三四五六日天])$/.exec(value)
  if (weekday) {
    const days = '一二三四五六日'
    return weekday[1]! + days[(days.indexOf(weekday[2]!.replace('天', '日')) + offset) % 7]
  }
  const month = /^(0?[1-9]|1[0-2])月$/.exec(value)
  if (month) return String((Number(month[1]) - 1 + offset) % 12 + 1).padStart(value.startsWith('0') ? 2 : 1, '0') + '月'
  return source
}

type Snapshot = { grid: Grid; cursor: Cell }
export type History = { past: Snapshot[]; future: Snapshot[]; now: Snapshot; typing?: Cell }
export type Change = { type: 'edit'; grid: Grid; cursor: Cell; typing?: boolean } |
  { type: 'undo' | 'redo' | 'leave' }

/** Group keystrokes in the same cell, but preserve each paste, sort and fill
 * as its own undo step. Retain at most 50 changes in this dialog. */
export function gridHistory(history: History, change: Change): History {
  const { past, future, now, typing } = history
  switch (change.type) {
    case 'leave':
      return typing ? { ...history, typing: undefined } : history
    case 'undo':
      return past.length ? { past: past.slice(0, -1), future: [...future, now], now: past.at(-1)! } : history
    case 'redo':
      return future.length ? { past: [...past, now], future: future.slice(0, -1), now: future.at(-1)! } : history
    case 'edit': {
      const { grid, cursor } = change
      if (grid === now.grid) return history
      const same = change.typing && typing?.column === cursor.column && typing.row === cursor.row
      return {
        now: { grid, cursor },
        past: same ? past : [...past.slice(-49), { ...now, cursor }],
        future: [],
        typing: change.typing ? cursor : undefined,
      }
    }
  }
}
