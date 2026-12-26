import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { parseBlocks } from '@flomo/core'
import { footnotes, liveFootnotes } from '../src/footnotes.ts'
import { liveRows } from '../src/markdown-live.ts'

describe('multiline Markdown footnotes', () => {
  it('keeps continuation paragraphs under one number and resumes ordinary prose immediately', () => {
    const body = '参见[^注]，再见[^注]\n[^注]: 第一行\n    **第二行**\n\n\t第三行[^原文]\n普通正文\n[^原文]: 来源'
    const { parts, references } = footnotes(parseBlocks(body))
    assert.deepEqual([...references], ['注', '原文'])
    assert.deepEqual(parts, [
      { type: 'paragraph', text: '参见[^注]，再见[^注]' },
      { type: 'footnote', label: '注', number: 1, text: '第一行\n**第二行**\n\n第三行[^原文]' },
      { type: 'paragraph', text: '普通正文' },
      { type: 'footnote', label: '原文', number: 2, text: '来源' },
    ])
    const notes = liveFootnotes(liveRows(body))
    assert.deepEqual(notes.get('注'), { start: body.indexOf('第一行'), text: '第一行\n**第二行**\n\n第三行[^原文]' })
  })

  it('jumps to the first content line after a blank marker, including CRLF and UTF-16 offsets', () => {
    const body = '🌳[^a]\r\n\r\n  [^a]:  \r\n    内容\r\n \t补充\r\n\r\n    第二段\r\n# 新标题'
    const { definitions } = footnotes(parseBlocks(body))
    const text = '内容\n补充\n\n第二段'
    assert.equal(definitions.get('a')?.text, text)
    assert.deepEqual(liveFootnotes(liveRows(body)).get('a'), { text, start: body.indexOf('内容') })
  })

  it('never captures unrelated lists, fences, tables, headings or ordinary following paragraphs', () => {
    for (const suffix of [
      '- [ ] 待办', '    - 缩进列表', '~~~md\n[^b]: 代码\n~~~', '    ~~~js\n    code\n    ~~~',
      '| 表头 | 数量 |\n| --- | --- |\n| 甲 | 10 |', '# 章节', '> 引用', '  缩进不足', '正文',
    ]) {
      const body = '说明[^a]\n\n[^a]: 甲\n    乙\n\n' + suffix
      const { definitions, parts } = footnotes(parseBlocks(body))
      assert.deepEqual([...definitions.keys()], ['a'], suffix)
      assert.equal(definitions.get('a')?.text, '甲\n乙', suffix)
      assert.equal(liveFootnotes(liveRows(body)).get('a')?.text, '甲\n乙', suffix)
      assert.notEqual(parts.at(-1)?.type, 'footnote', suffix)
    }
  })

  it('keeps the first definition, shows duplicate source, and leaves an unfinished marker unresolved', () => {
    const body = '正文[^a]\n[^a]: 原文\n    补充\n[^a]: 另一条\n    仍可读\n[^b]:\n正文继续'
    const { definitions, parts } = footnotes(parseBlocks(body))
    assert.deepEqual([...definitions.keys()], ['a'])
    assert.equal(definitions.get('a')?.text, '原文\n补充')
    assert.deepEqual(parts.slice(-2), [
      { type: 'paragraph', text: '[^a]: 另一条\n    仍可读' },
      { type: 'paragraph', text: '[^b]:\n正文继续' },
    ])
    assert.deepEqual([...liveFootnotes(liveRows(body)).keys()], ['a'])
  })

  it('ignores example citations inside a quoted code sample when numbering references', () => {
    const body = '> [!TIP]\n> ~~~md\n> [^b]\n> ~~~\n> 正文[^a]\n\n[^a]: 甲\n    详情\n[^b]: 乙'
    const { references, definitions } = footnotes(parseBlocks(body))
    assert.deepEqual([...references], ['a'])
    assert.equal(definitions.get('a')?.number, 1)
  })
})
