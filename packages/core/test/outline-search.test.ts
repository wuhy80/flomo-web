import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { findInOutline, readOutline, replaceInOutline, writeOutline } from '../src/index.ts'

describe('outline search and replace', () => {
  it('visits every occurrence in a row with original textarea offsets and accepts literal punctuation', () => {
    const { rows } = readOutline('- 🙂 C++ c++ C++\n- C++')
    assert.deepEqual(findInOutline(rows, 'C++').map((m) => [m.at, m.start, m.end]),
      [[0, 3, 6], [0, 7, 10], [0, 11, 14], [1, 0, 3]])
    assert.equal(findInOutline(rows, 'C++', true).length, 3)
    assert.equal(findInOutline(rows, '').length, 0)
    assert.equal(findInOutline(rows, '++ ').length, 2)
    const next = replaceInOutline(rows, findInOutline(rows, 'C++'), '$1')
    assert.equal(next[0]?.text, '🙂 $1 $1 $1')
    assert.equal(rows[0]?.text, '🙂 C++ c++ C++')
  })
  it('keeps structural data, hard breaks, inline links, dates, tables, references and code intact', () => {
    const date = '#日记/2026/12/25'
    const text = date + '\n- [x] 2026计划  \n  再见2026\n  - `2026` [[2026]] @[2026] #日记/2026/12/25\n' +
      '- **`2026`** [链接](https://demo/2026) ![图](2026/i.png) https://demo/2026\n' +
      '```\n2026\n```\n| 2026 |\n| --- |\n| 2026 |'
    const doc = readOutline(text, date)
    const hits = findInOutline(doc.rows, '2026')
    assert.equal(hits.filter((m) => m.editable).length, 2)
    const rows = replaceInOutline(doc.rows, hits, '今年')
    assert.equal(writeOutline({ ...doc, rows }), text.replace('2026计划', '今年计划').replace('再见2026', '再见今年'))
  })
  it('supports deleting an exact occurrence without changing its neighbours', () => {
    const { rows } = readOutline('- 一二一二')
    assert.equal(replaceInOutline(rows, findInOutline(rows, '二').slice(1), '')[0]?.text, '一二一')
  })
})
