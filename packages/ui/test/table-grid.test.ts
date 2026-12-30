import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { parseBlocks, stringifyTable } from '@flomo/core'
import { address, bounds, hasFormula, letter, remapFormula, tableResults } from '../src/table-grid.ts'
import { clipboardGrid, gridHistory, moveGrid, putGrid, regionText, series, setRegion } from '../src/table-grid-edit.ts'
import type { Grid, History } from '../src/table-grid-edit.ts'

describe('table formula display', () => {
  it('aggregates only numbers, supports multiple regions and ignores its own cell', () => {
    const data = [['1,234', '22kg', '0.1'], ['-1', '3', '0.2'],
      ['=sum(A2:A1000, B3)', '=AVERAGE(C2:C3)', '=COUNT(B1:B9)'],
      ['=Min(A2:B3)', '=MAX(A2:B3)', '=SUM(C2:C3)']]
    const result = tableResults(['物品', '金额', '比例'], data)
    assert.deepEqual(result[2], ['1235', '0.15', '3'])
    assert.deepEqual(result[3], ['-1', '1234', '0.3'])
    assert.equal(data[2]![0], '=sum(A2:A1000, B3)')
  })
  it('does not rewrite Markdown or run expressions', () => {
    const body = [['=SUM(A0)', '3 = 1 + 2', '=1+1', '=SUM(0:A1)', '=SUM(A2)+2', '=MAX()']]
    assert.equal(hasFormula(body), false)
    assert.deepEqual(tableResults(body[0]!, body), body)
  })
  it('counts the header as row one and detects cycles without visiting out-of-bounds cells', () => {
    const formulas = [['=SUM(A1)', '=SUM(C2)', '=SUM(B2)', '=SUM(ZZ99:ZZ99999)']]
    assert.equal(hasFormula(formulas), true)
    assert.deepEqual(tableResults(['5', '', '', ''], formulas), [['5', '#循环!', '#循环!', '0']])
    assert.deepEqual(tableResults([''], [['=SUM(A1:ZZ9999999)'], ['41']]), [['41'], ['41']])
  })
  it('keeps formula source through editing, parsing and independent display', () => {
    const raw = stringifyTable(['金额', '税率'], [['11', '0.11'], ['42', '0.12'], ['=SUM(A2:A3)', '=MAX(B2:B3)']])
    const parsed = parseBlocks(raw)[0]
    assert.ok(parsed?.type === 'table')
    assert.deepEqual(tableResults(parsed.head, parsed.rows).at(-1), ['53', '0.12'])
    assert.equal(stringifyTable(parsed.head, parsed.rows, parsed.align), raw)
  })
})

const grid: Grid = {
  cells: [['品名', '数量'], ['甲', '3'], ['乙', '5'], ['合计', '=SUM(B2:B3)']],
  align: ['left', 'right'], widths: [110, 170],
}
const cursor = { row: 1, column: 0 }
const range = bounds({ row: 2, column: 1 }, cursor)

describe('table grid selection and structure', () => {
  it('normalizes reverse selections and copies a rectangle as spreadsheet data', () => {
    assert.equal(letter(26), 'AA')
    assert.equal(address(range), 'A2:B3')
    assert.equal(regionText(grid.cells, range), '甲\t3\n乙\t5')
    const next = setRegion(grid, range, () => '')
    assert.deepEqual(next.cells, [grid.cells[0], ['', ''], ['', ''], grid.cells[3]])
    assert.equal(grid.cells[1]![0], '甲')
    const fields = [['A "quoted" value', 'a\tb'], ['C', 'D']]
    assert.deepEqual(clipboardGrid(regionText(fields, bounds({ row: 0, column: 0 }, { row: 1, column: 1 }))), fields)
    const column = [['一'], ['a\tb'], ['']]
    assert.deepEqual(clipboardGrid(regionText(column, bounds({ row: 0, column: 0 }, { row: 2, column: 0 }))), column)
    assert.equal(regionText(fields, bounds({ row: 0, column: 0 }, { row: 0, column: 0 })), 'A "quoted" value')
  })
  it('pastes Markdown or TSV at an offset, extending without discarding surrounding cells', () => {
    const copied = clipboardGrid('品名 | 数量\n--- | ---\n甲\\|乙 | 15')
    assert.deepEqual(copied, [['品名', '数量'], ['甲|乙', '15']])
    const next = putGrid(grid, 3, 1, copied!)!
    assert.deepEqual(next.cells.slice(3), [['合计', '品名', '数量'], ['', '甲|乙', '15']])
    assert.deepEqual(next.align, ['left', 'right', null])
    assert.deepEqual(next.widths, [110, 170, 126])
    assert.deepEqual(clipboardGrid('A\t1\r\nB\t2\r\n'), [['A', '1'], ['B', '2']])
    assert.deepEqual(clipboardGrid('A\nB\nC'), [['A'], ['B'], ['C']])
    assert.equal(clipboardGrid('ordinary prose'), null)
    assert.equal(putGrid(grid, 5000, 0, [['x']]), null)
  })
  it('moves rows and columns with their metadata and repairs affected references', () => {
    const next = moveGrid(grid, 'column', 1, 0)
    assert.deepEqual(next.align, ['right', 'left'])
    assert.deepEqual(next.widths, [170, 110])
    assert.equal(next.cells[3]![0], '=SUM(A2:A3)')
    const moved = moveGrid(grid, 'row', 1, 3)
    assert.equal(moved.cells[2]![1], '=SUM(B2,B4)')
    assert.equal(tableResults(moved.cells[0]!, moved.cells.slice(1))[1]![1], '8')
    const deleted = moveGrid(grid, 'row', 1)
    assert.equal(deleted.cells[2]![1], '=SUM(B2)')
    assert.equal(remapFormula('=SUM(B2)', 'row', 1), '=SUM(#REF!)')
    assert.equal(remapFormula('=SUM(C2:D6)', 'column', 0), '=SUM(B2:C6)')
    assert.equal(remapFormula('=SUM(C2:D6)', 'column', 4, 3), '=SUM(C2:C6,E2:E6)')
    assert.equal(remapFormula('=sum( C2:D6 )', 'column', 5), '=sum( C2:D6 )')
  })
  it('fills conventional number, date, weekday or month series, copying other text exactly', () => {
    assert.equal(series('009', 2), '011')
    assert.equal(series('2024-02-28', 1), '2024-02-29')
    assert.equal(series('2023-02-29', 1), '2023-02-29')
    assert.equal(series('星期五', 3), '星期一')
    assert.equal(series('周日', 1), '周一')
    assert.equal(series('12月', 1), '1月')
    assert.equal(series('=SUM(B2:B6)', 2), '=SUM(B2:B6)')
  })
  it('groups keystrokes by focus session and records a fill as one reversible edit', () => {
    const initial: History = { past: [], now: { grid, cursor }, future: [] }
    const change = (h: History, text: string, typing: boolean) => gridHistory(h, {
      type: 'edit', cursor, typing, grid: setRegion(h.now.grid, typing ? bounds(cursor, cursor) : range, () => text),
    })
    const typed = change(change(initial, '首', true), '首行', true)
    assert.equal(typed.past.length, 1)
    const reentered = change(gridHistory(typed, { type: 'leave' }), '首项', true)
    const filled = change(reentered, '覆盖', false)
    const undone = gridHistory(filled, { type: 'undo' })
    assert.equal(undone.now.grid, reentered.now.grid)
    assert.equal(gridHistory(undone, { type: 'undo' }).now.grid, typed.now.grid)
    assert.equal(gridHistory(undone, { type: 'redo' }).now.grid, filled.now.grid)
    assert.equal(change(undone, '替换', true).future.length, 0)
  })
})
