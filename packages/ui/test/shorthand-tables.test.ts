import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { parseBlocks, parseTags, readOutline, stringifyTable, tableRangeAt, writeOutline } from '@flomo/core'
import { deleteTag } from '../../core/src/tags.ts'
import { tableCell } from '../src/markdown-document.ts'
import { liveRows } from '../src/markdown-live.ts'

function readTable(source: string) {
  const block = parseBlocks(source)[0]
  assert.ok(block?.type === 'table')
  return block
}

describe('Markdown tables with optional outer pipes', () => {
  const table = '名称 | 数量\n:--- | ---:\n苹果 | 2'

  it('reads either border independently and preserves extra columns on serialization', () => {
    const source = table + '\n| 梨 | 3\n香蕉 | 4 |\n枣 | 5 | 备注'
    const block = readTable(source)
    assert.deepEqual(block.head, ['名称', '数量', ''])
    assert.deepEqual(block.align, ['left', 'right', null])
    assert.deepEqual(block.rows, [['苹果', '2', ''], ['梨', '3', ''], ['香蕉', '4', ''], ['枣', '5', '备注']])
    assert.deepEqual(parseBlocks(stringifyTable(block.head, block.rows, block.align)), [block])
    assert.deepEqual(readTable('A | B\n- | -\n甲|乙').rows, [['甲', '乙']])
  })

  it('keeps aliases, escaped pipes, formulas and matched backtick runs inside cells', () => {
    const source = table + '\n[[计划|进度]] | ``a`|b`` | $|x|$\n甲\\|乙 | 末尾\\|\n``未闭合|后列'
    assert.deepEqual(readTable(source).rows, [
      ['苹果', '2', ''],
      ['[[计划|进度]]', '``a`|b``', '$|x|$'],
      ['甲|乙', '末尾|', ''],
      ['``未闭合', '后列', ''],
    ])
    assert.equal(tableCell(source, 2, 2)?.replace('完成'), source.replace('$|x|$', '完成'))
    assert.equal(tableCell(source, 3, 1)?.text, '末尾|')
  })

  it('uses one table range in the outline, live editor and table dialog', () => {
    const source = '前 | 言\n' + table + '\n# 下文 | 标题'
    const outline = readOutline(source)
    assert.equal(writeOutline(outline), source)
    assert.deepEqual(outline.rows.map(row => row.kind), ['text', 'block', 'heading'])
    assert.deepEqual(liveRows(source).map(row => row.source), ['前 | 言', table, '# 下文 | 标题'])
    for (const part of ['名称', '---', '2']) {
      assert.deepEqual(tableRangeAt(source, source.indexOf(part)), { startLine: 1, endLine: 3 })
    }
    assert.equal(tableRangeAt(source, 0), null)
    assert.equal(tableRangeAt(source, source.length), null)
    const sample = '```md\n' + table + '\n```'
    assert.equal(tableRangeAt(sample, sample.indexOf('苹果')), null)
  })

  it('ends before other blocks and prose containing only literal pipes', () => {
    for (const line of ['- 清单 | 事项', '> 引用 | 内容', '# 标题 | 章节', '```js | test', '[[目标|别名]]',
      '``a`|b``', '甲\\|乙', '$|x|$', '$$|x|$$', '|']) {
      const source = table + '\n' + line
      assert.deepEqual(readTable(source).rows, [['苹果', '2']], line)
      assert.equal(tableRangeAt(source, source.length), null, line)
    }
  })

  it('edits only the requested cell and preserves raw spacing and optional borders', () => {
    const source = table + '\n  | 梨   | 3\n香蕉 |4|  '
    assert.equal(tableCell(source, 0, 1)?.replace('价格'), source.replace('数量', '价格'))
    assert.equal(tableCell(source, 1, 0)?.replace('A|B'), source.replace('苹果', 'A\\|B'))
    assert.equal(tableCell(source, 2, 0)?.replace('桃'), source.replace('梨', '桃'))
    assert.equal(tableCell(source, 3, 1)?.replace('5'), source.replace('4', '5'))
    const wide = source + '\n枣 | 6 | 备注'
    assert.deepEqual(readTable(tableCell(wide, 1, 2)!.replace('补充')).rows[0], ['苹果', '2', '补充'])
  })

  it('preserves columns when an edit changes the role of a delimiter or the first character', () => {
    const compact = '甲|乙\n---|---\n左|右'
    for (const first of ['', '# 标题', '- 事项', '> 引用', '末尾\\']) {
      assert.deepEqual(readTable(tableCell(compact, 1, 0)!.replace(first)).rows, [[first, '右']])
    }
    assert.deepEqual(readTable(tableCell(compact, 0, 0)!.replace('')).head, ['', '乙'])
    assert.deepEqual(readTable(tableCell(compact, 1, 1)!.replace('')).rows, [['左', '']])
  })

  it('keeps empty outer cells after deleting a tag, without altering fenced examples', () => {
    const source = table + '\n#书|保留\n保留|#书'
    assert.deepEqual(parseTags(source), ['书'])
    assert.deepEqual(readTable(deleteTag(source, '书')).rows, [['苹果', '2'], ['', '保留'], ['保留', '']])
    const fenced = '~~~md\n' + source + '\n~~~'
    assert.equal(deleteTag(fenced, '书'), fenced)
  })
})
