import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { acceptIndex, calloutHeader, indexBody, parseBlocks, parseTags, stringifyTable } from '@flomo/core'
import { imageRowKeys, liveCaret, liveInline, liveRange, liveRows } from '../src/markdown-live.ts'
import { tableCell } from '../src/markdown-document.ts'
import { selectionPair } from '../src/format-tools.ts'
import { insertWiki, suggestWiki, wikiFragment } from '../src/wiki-suggestions.ts'

describe('in-place Markdown', () => {
  it('keeps blank lines, hard breaks, headings and block boundaries at their exact source offsets', () => {
    const units = ['', '# **目录**', '  ', '  - [x] 甲  \n    乙', '4. 第二段', '> 一\n> 二',
      '| 项目 |\n| --- |\n| 数学 |', '```js\n# 标题\n\n- [ ] 代码\n```', '', '']
    const value = units.join('\n')
    const rows = liveRows(value)
    assert.deepEqual(rows.map((r) => r.source), units)
    for (const [i, row] of rows.entries()) {
      assert.equal(row.line, value.slice(0, row.start).split('\n').length - 1)
      assert.equal(row.source, value.slice(row.start, row.end))
      assert.deepEqual(liveRange(rows, row.start, row.end), { first: i, last: i })
    }
    assert.equal(rows[4]?.number, 4)
    assert.deepEqual(liveRange(rows, 0, value.length), { first: 0, last: units.length - 1 })
    assert.deepEqual(liveRows('').map((r) => r.source), [''])
  })
  it('preserves distinct image rows through line shifts, resize and label changes', () => {
    const original = '上文\n![甲](2026-12-25/a.jpg)\n- ![乙](2026-12-25/a.jpg)\n![丙](https://example.org/b.png)'
    const keys = imageRowKeys(liveRows(original))
    assert.equal(new Set(keys.values()).size, 3)
    const changed = '```md\n![示例](2026-12-25/a.jpg)\n```\n\n' + original.replace('[甲]', '[新说明]').replace('.jpg)', '.jpg){width=180}')
    assert.deepEqual([...imageRowKeys(liveRows(changed)).values()], [...keys.values()])
    assert.notEqual(imageRowKeys(liveRows(original.replace('a.jpg', 'other.jpg'))).get(1), keys.get(1))
  })
  it('keeps an unfinished fence editable without rendering fake headings and tasks', () => {
    const text = '说明\n```md\n- [ ] 任务\n# 不是标题\n'
    const rows = liveRows(text)
    assert.equal(rows.length, 2)
    assert.equal(liveCaret(rows[1]!, 2), text.indexOf('- [') + 2)
    assert.equal(rows[1]?.end, text.length)
  })
  it('reveals only the active run and preserves UTF-16 offsets through hidden syntax', () => {
    const src = '## 🧠 **计划** ==总结== [[ 项目 | 标题 ]]'
    const layout = liveInline(src, src.indexOf('划'))!
    assert.equal(layout.level, 2)
    assert.deepEqual(layout.parts.filter(p => !p.raw).map(p => p.token.type), ['mark', 'link'])
    assert.equal(layout.parts.at(-1)?.end, src.length)
    assert.equal(liveInline('> 提示\n> 内容', 1), null)
    assert.equal(liveInline('![图](a.png)', 3), null)
    assert.ok(selectionPair('**文字**', 2, 4, '**', '**').wrappedOutside)
    assert.ok(!selectionPair('**文字**', 2, 4, '*', '*').wrappedOutside)
  })
  it('recognises adjacent alerts and retains normal quotes', () => {
    const src = '> 引用\n> [!tip]- 提醒\n> 甲\n> [!SUCCESS]+ 完成\n> 乙'
    assert.equal(liveRows(src).length, 3)
    assert.equal(parseBlocks(src).length, 3)
    assert.deepEqual(calloutHeader('[!tip]- 提醒'), { kind: 'TIP', collapsed: true, title: '提醒', prefix: 8 })
    assert.equal(calloutHeader('[!success]+')?.collapsed, false)
    assert.equal(calloutHeader('[!OTHER]'), null)
  })
  it('shares escaped pipe handling between the preview, cell editor and table dialog', () => {
    const src = '| A | B |\n| --- | --- |\n| a\\|b | c |'
    assert.equal(tableCell(src, 1, 0)?.text, 'a|b')
    assert.equal(tableCell(src, 1, 1)?.replace('x|y'), src.replace(' c ', ' x\\|y '))
    const rows = [['a|b', 'c'], ['[[项目|别名]]', 'c\\|d']]
    const table = parseBlocks(stringifyTable(['A', 'B'], rows))[0]
    assert.deepEqual(table?.type === 'table' && table.rows, rows)
  })
  it('maps rendered text inside nested marks and after media, urls and compact references', () => {
    const cases = [
      ['## 计划 **_专注_**', '计划 专', '注'],
      ['  - [ ] ==阅读== #书', '阅读 #', '书'],
      ['- 甲  \n  乙丙', '甲\n乙', '丙'],
      ['> **甲**\n> 乙丙', '甲\n乙', '丙'],
      ['[链接](https://example.org)文字', '链接文', '字'],
      ['![图片](abc.png)正文', '正', '文'],
      ['[[项目#标题|别名]]后一段', '别名后', '一'],
      ['[[项目#标题|别名]]后一段', '别', '名'],
      ['\\#标签后面', '#标签后', '面'],
      ['> [!NOTE]- 备注\n> 内容', '备注\n内', '容'],
      ['[[ 话题 ]]后一段', '[[话题]]后', '一'],
      ['@[sample]🧠笔记', 'MEMO>🧠笔', '记'],
    ] as const
    for (const [text, visible, target] of cases) {
      assert.equal(liveCaret(liveRows(text)[0]!, visible.length), text.indexOf(target), text)
    }
  })
})

describe('wiki completion', () => {
  it('limits completion to an open fragment on this line, outside code', () => {
    const text = '段落\n[[深度'
    assert.deepEqual(wikiFragment(text, text.length), { start: 3, query: '深度', kind: '[[' })
    for (const input of ['[[完成]]', '[[甲\n乙', '`[[字', '```\n[[字', '[[字]', '[[', '\\[[字']) {
      assert.equal(wikiFragment(input, input === '[[' ? 1 : input.length), null)
    }
  })
  it('offers deduplicated topics, tags and prose without fenced examples', () => {
    const memos = ['# 深度工作\n[[深度工作]] #读书', '```\n深度示例\n```', '深度阅读。'].map((content, i) => ({
      id: String(i), content, createdAt: '2026-01-02T12:00:00Z', updatedAt: '', tags: parseTags(content),
    }))
    const list = suggestWiki('深度', [{ tag: '深度学习', count: 3 }], memos)
    assert.deepEqual(list.map((v) => v.text), ['[[深度学习]]', '[[深度工作]]', '[[深度阅读]]'])
  })
  it('suggests matching headings until the alias begins', () => {
    const memo = { id: '1', content: '# 项目\n## **阶段一**\n## 预算', createdAt: '', updatedAt: '', tags: [] }
    assert.deepEqual(suggestWiki('项目#阶', [], [memo]).map(o => o.text), ['[[项目#阶段一]]'])
    const unrelated = { ...memo, id: '2', content: '# 无关\n## 阶段二' }
    const literal = { ...memo, id: '3', content: '项目\n\n~~~\n## 阶段三\n~~~' }
    const memos = [unrelated, literal, memo]
    for (const note of memos) acceptIndex(note, note.content, indexBody(note.content))
    assert.deepEqual(suggestWiki('项目#阶', [], memos).map(o => o.text), ['[[项目#阶段一]]'])
    assert.deepEqual(suggestWiki('项目#阶段一|', [], [memo]), [])
  })
  it('replaces only the fragment and consumes existing closing brackets', () => {
    assert.deepEqual(insertWiki('[[项|别名]]', 0, 3, '[[项目]]'), { value: '[[项目|别名]]', caret: 9 })
    for (const suffix of ['', ']', ']]', '度工作]]']) {
      assert.deepEqual(insertWiki('前[[深' + suffix + '后', 1, 4, '[[深度]]'), { value: '前[[深度]]后', caret: 7 })
    }
  })
})
