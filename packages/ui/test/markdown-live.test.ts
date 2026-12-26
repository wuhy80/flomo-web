import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { parseTags } from '@flomo/core'
import { imageRowKeys, liveCaret, liveRange, liveRows } from '../src/markdown-live.ts'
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
  it('maps rendered text inside nested marks and after media, urls and compact references', () => {
    const cases = [
      ['## 计划 **_专注_**', '计划 专', '注'],
      ['  - [ ] ==阅读== #书', '阅读 #', '书'],
      ['- 甲  \n  乙丙', '甲\n乙', '丙'],
      ['> **甲**\n> 乙丙', '甲\n乙', '丙'],
      ['[链接](https://example.org)文字', '链接文', '字'],
      ['![图片](abc.png)正文', '正', '文'],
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
  it('replaces only the fragment and consumes existing closing brackets', () => {
    for (const suffix of ['', ']', ']]', '度工作]]']) {
      assert.deepEqual(insertWiki('前[[深' + suffix + '后', 1, 4, '[[深度]]'), { value: '前[[深度]]后', caret: 7 })
    }
  })
})
