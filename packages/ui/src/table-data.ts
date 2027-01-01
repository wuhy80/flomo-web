import { hasFormula, numeric } from './table-grid.ts'

export type SortKey = { column: number; ascending: boolean }
export type ColumnFilter = { column: number; query: string }

/** Return the original row numbers. Filtering never hides cells from a
 * rectangular edit, removes rows, or reindexes any formula references. */
export function visibleTableRows(rows: string[][], filter: ColumnFilter, order: readonly SortKey[]) {
  const q = filter.query.trim().toLowerCase()
  const indices: number[] = []
  rows.forEach((row, i) => {
    if (!q || (filter.column === -1 ? row.some(cell => cell.toLowerCase().includes(q))
      : row[filter.column]?.toLowerCase().includes(q))) indices.push(i)
  })
  if (!order.length) return indices
  const collator = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' })
  return indices.sort((a, b) => {
    for (const { column, ascending } of order) {
      const x = rows[a]![column]?.trim() ?? ''
      const y = rows[b]![column]?.trim() ?? ''
      if (!x || !y) {
        if (x !== y) return x ? -1 : 1
        continue
      }
      const left = numeric(x)
      const right = numeric(y)
      const delta = left !== undefined && right !== undefined ? left - right :
        left !== undefined ? -1 : right !== undefined ? 1 : collator.compare(x, y)
      if (delta) return ascending ? delta : -delta
    }
    return 0
  })
}

export function sortTable(rows: string[][], order: readonly SortKey[]) {
  if (hasFormula(rows)) return null
  return visibleTableRows(rows, { column: -1, query: '' }, order).map(index => rows[index]!)
}

export const CSV_LIMIT = 250000

/** A header followed by a rectangular CSV file. Quoted line breaks become
 * spaces since Markdown table cells cannot span multiple source lines. */
export function readCsv(text: string): string[][] {
  if (text.length > CSV_LIMIT) throw Error('CSV 超过 250 KB，请分批导入。')
  const input = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  if (!input.trim() || input.includes('\0')) throw Error('请选择有内容的 UTF-8 CSV 文件。')
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  let closed = false
  let width = 0
  for (let i = 0; i <= input.length; i++) {
    const c = input[i]
    if (quoted) {
      if (c === undefined) throw Error('CSV 引号未闭合，请检查文件。')
      if (c === '"') {
        if (input[i + 1] === '"') { cell += c; i++ }
        else { closed = true; quoted = false }
      } else cell += c === '\n' ? ' ' : c
    } else if (c === ',' || c === '\n' || c === undefined) {
      if (c === undefined && input.endsWith('\n')) break
      row.push(cell)
      if (row.length * (rows.length + 1) > 10000) throw Error('表格超过 10,000 个单元格，请拆分后导入。')
      if (c !== ',') {
        width = Math.max(width, row.length)
        if (width * (rows.length + 1) > 10000) throw Error('表格超过 10,000 个单元格，请拆分后导入。')
        rows.push(row)
        row = []
      }
      cell = ''
      closed = false
    } else if (closed || (c === '"' && cell.length)) {
      throw Error('CSV 引号位置不正确，请检查文件。')
    } else if (c === '"') quoted = true
    else cell += c
  }
  // stringifyTable pads each column to the widest cell across all rows.
  // Bound this cost even if the whole CSV is a single wide field and many blanks.
  const sizes = Array<number>(width).fill(3)
  for (const row of rows) {
    while (row.length < width) row.push('')
    row.forEach((s, i) => { sizes[i] = Math.max(sizes[i]!, s.length) })
  }
  if (sizes.reduce((sum, n) => sum + n, 0) * rows.length > 1000000) {
    throw Error('部分单元格过长，生成的 Markdown 表格过大。请缩短内容。')
  }
  return rows
}

/** Emit UTF-8 with a BOM for desktop spreadsheets. Escape formula-like text
 * while keeping ordinary signed numbers numeric. Only export display values. */
export function writeCsv(rows: readonly string[][]) {
  const field = (value: string) => {
    const unsafe = /^(?:[\t\r\n]|\s*[=+@\-＝＋＠－])/.test(value) && !/^[+-]\d+(?:\.\d+)?$/.test(value)
    return '"' + (unsafe ? "'" : '') + value.replaceAll('"', '""') + '"'
  }
  return '\uFEFF' + rows.map(row => row.map(field).join(',')).join('\r\n') + '\r\n'
}
