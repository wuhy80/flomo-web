import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { parseBlocks, stringifyTable } from '@flomo/core'
import { hasFormula, tableResults } from '../src/table-grid.ts'
import { CSV_LIMIT, readCsv, sortTable, visibleTableRows, writeCsv } from '../src/table-data.ts'

describe('table data view', () => {
  const rows = [['Book', '10'], ['Pen', '2'], ['book', '2'], ['Book', ''], ['Pen', '11']]
  const keys = [{ column: 0, ascending: true }, { column: 1, ascending: false }]
  it('returns original row indices and keeps blanks last', () => {
    assert.deepEqual(visibleTableRows(rows, { column: 0, query: ' bOo ' }, keys), [0, 2, 3])
    assert.deepEqual(visibleTableRows(rows, { column: -1, query: '2' }, keys), [2, 1])
    assert.deepEqual(visibleTableRows(rows, { column: 1, query: 'pen' }, keys), [])
    assert.deepEqual(sortTable(rows, keys), [rows[0], rows[2], rows[3], rows[4], rows[1]])
    assert.deepEqual(rows[1], ['Pen', '2'])
  })
  it('sorts signed numbers and decimals numerically and stable ties in source order', () => {
    const data = ['2.5', '-1', '2.10', '', '-10', '2.5', '1,234'].map(s => [s])
    assert.deepEqual(visibleTableRows(data, { column: -1, query: '' }, keys), [4, 1, 2, 0, 5, 6, 3])
  })
  it('uses computed values for filtering and export without moving source references', () => {
    const source = [['1'], ['2'], ['=SUM(A2:A3)']]
    assert.equal(hasFormula(source), true)
    assert.equal(sortTable(source, keys), null)
    const results = tableResults(['值'], source)
    assert.deepEqual(visibleTableRows(results, { column: 0, query: '3' }, keys), [2])
    assert.equal(writeCsv(results), '\uFEFF"1"\r\n"2"\r\n"3"\r\n')
  })
})

describe('CSV import and export', () => {
  it('reads BOM, CRLF, doubled quotes, commas, pipes, line breaks and short records', () => {
    const source = '\uFEFF品名,数量,备注\r\n"甲,乙",3,"说""好""\r\n明天"\r\nA|B,5\r\n'
    const rows = readCsv(source)
    assert.deepEqual(rows, [['品名', '数量', '备注'], ['甲,乙', '3', '说"好" 明天'], ['A|B', '5', '']])
    assert.deepEqual(readCsv(writeCsv(rows)), rows)
    const parsed = parseBlocks(stringifyTable(rows[0]!, rows.slice(1)))[0]
    assert.ok(parsed?.type === 'table')
    assert.deepEqual(parsed.rows, rows.slice(1))
  })
  it('defuses spreadsheet formula prefixes without escaping ordinary signed numbers', () => {
    const rows = [['=A1', ' +cmd', '-cmd', '@a', '\ttext', '＝A1', '-12', '+0.1']]
    assert.deepEqual(readCsv(writeCsv(rows)), [["'=A1", "' +cmd", "'-cmd", "'@a", "'\ttext", "'＝A1", '-12', '+0.1']])
  })
  it('rejects malformed input and pathological Markdown expansion', () => {
    for (const source of ['', '  ', 'a\0b', 'a"', '"a', '"a"b', 'a'.repeat(CSV_LIMIT + 1), 'x,y\n'.repeat(5001),
      'x'.repeat(1000) + '\n'.repeat(1100)]) assert.throws(() => readCsv(source))
    assert.deepEqual(readCsv('a,b\n0,'), [['a', 'b'], ['0', '']])
  })
})
