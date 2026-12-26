import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  codeFenceRanges, headingLabel, isInsideFence, mapMemoImages, parseBlocks, parseLinks, parseTags,
  quoteParts, tagFragmentAtCaret, wikiHeadings,
} from '@flomo/core'
import { deleteTag } from '../../core/src/tags.ts'
import { headingTargets } from '../src/markdown-anchors.ts'
import { documentHits } from '../src/markdown-document.ts'
import { imageRowKeys, liveCaret, liveRows, quoteCaret } from '../src/markdown-live.ts'
import { moveImage, resizeImage } from '../src/image-size.ts'
import { wikiFragment } from '../src/wiki-suggestions.ts'
import { continueListOnEnter, createFormatTools, selectionPair } from '../src/format-tools.ts'
import { footnotes } from '../src/footnotes.ts'

const ranges = (value: string) => [...codeFenceRanges(value)].map(([a, b]) => value.slice(a, b))

describe('Markdown literal blocks', () => {
  it('parses single-line and multiline display math only on dedicated lines', () => {
    const body = '  $$x^2$$  \n$$\n\\text{#例 [[说明]]}\n$$\n正文 $$y$$\n## 下一节'
    assert.deepEqual(parseBlocks(body), [
      { type: 'code', language: 'math', code: 'x^2' },
      { type: 'code', language: 'math', code: '\\text{#例 [[说明]]}' },
      { type: 'paragraph', text: '正文 $$y$$' },
      { type: 'heading', level: 2, text: '下一节' },
    ])
    assert.deepEqual(ranges(body), ['  $$x^2$$  ', '$$\n\\text{#例 [[说明]]}\n$$'])
    assert.deepEqual(liveRows(body).map(r => r.line), [0, 1, 4, 5])
    assert.equal(liveCaret(liveRows(body)[0]!, 1), body.indexOf('^'))
    assert.ok(isInsideFence(body, body.indexOf('x')))
    assert.equal(isInsideFence(body, body.indexOf('  \n')), false)
    assert.ok(isInsideFence('$$\n未完成\n', 7))
    assert.ok(isInsideFence('$$\n未完成\n$$ 继续', 9))
    assert.equal(isInsideFence('$$\n内容\n$$', 8), false)
    assert.deepEqual(parseTags(body), [])
    assert.deepEqual(parseLinks(body), [])
    assert.deepEqual(wikiHeadings('$$\n# 假标题\n$$\n## 真标题'), ['真标题'])
  })

  it('keeps callout-looking sample lines literal and resumes parsing after the fence', () => {
    const code = '> ````js\n> [!NOTE]\n> ```\n> #标签 [[标题]] [^假]\n> ````'
    const source = '> [!TIP] 测试\n' + code + '\n> 阅读[^真]\n> [!NOTE] 备注\n> $$x$$\n# 结束'
    assert.deepEqual(ranges(source), [code, '> $$x$$'])
    assert.deepEqual(liveRows(source).map(r => r.line), [0, 7, 9])
    const blocks = parseBlocks(source)
    assert.deepEqual(blocks.map(b => b.type), ['quote', 'quote', 'heading'])
    assert.deepEqual([...footnotes(blocks).references], ['真'])
    assert.deepEqual(parseTags(source), [])
    assert.deepEqual(parseLinks(source), [])
    const row = liveRows(source)[0]!
    assert.equal(quoteCaret(row, 1, 1, '[!NOTE]\n```\n#'.length), source.indexOf('标签'))
    assert.equal(quoteCaret(row, 6, 0, 1), source.indexOf('读'))
    assert.ok(blocks[0]?.type === 'quote')
    assert.deepEqual(quoteParts(blocks[0].text)[1], {
      line: 1, depth: 0, type: 'code', language: 'js', code: '[!NOTE]\n```\n#标签 [[标题]] [^假]',
    })
  })

  it('stops incomplete quoted fences at the enclosing quote boundary', () => {
    const source = '> > ~~~\n> > #示例\n> #外层\n#正文\n~~~text\n> ~~~\n#示例\n~~~'
    assert.deepEqual(ranges(source), ['> > ~~~\n> > #示例', '~~~text\n> ~~~\n#示例\n~~~'])
    assert.deepEqual(parseTags(source), ['外层', '正文'])
    assert.ok(isInsideFence(source, source.indexOf('示例')))
    assert.equal(isInsideFence(source, source.indexOf('外层')), false)
    assert.equal(isInsideFence(source, source.length), false)
  })

  it('keeps abbreviated table borders and quoted samples intact during bulk formatting', () => {
    const table = '主题 | 内容\n--- | ---\n甲 | 乙'
    const literal = table + '\n> ~~~\n> 样例\n> ~~~\n$$x^2$$'
    const value = '前言\n' + literal + '\n结尾'
    const el = { value, selectionStart: 0, selectionEnd: value.length }
    const tools = createFormatTools(() => el as HTMLTextAreaElement, text => { el.value = text })
    tools.wrapSelection('**', '**')
    assert.equal(el.value, '**前言**\n' + literal + '\n**结尾**')
    el.value = value
    el.selectionStart = value.indexOf('甲')
    tools.toggleList('ol')
    assert.equal(el.value, '前言\n' + literal + '\n1. 结尾')
  })

  it('continues only the enclosing quote when pressing Enter in sample code', () => {
    const source = '> [!NOTE]\r\n> ```\r\n> > sample\r\n> ```\r\n#真'
    assert.deepEqual(parseBlocks(source).map(b => b.type), ['quote', 'paragraph'])
    const caret = source.indexOf('sample') + 6
    assert.equal(continueListOnEnter(source, caret)?.value, source.replace('sample', 'sample\n> '))
    assert.equal(continueListOnEnter('~~~\n> sample', 12), null)
    assert.equal(continueListOnEnter('> > $$', 6)?.value, '> > $$\n> > ')
  })

  it('uses matching long delimiters when the inline-code shortcut wraps or unwraps a sample', () => {
    assert.equal(selectionPair('``样例``', 2, 4, '`', '`').before, '``')
    for (const [value, wrapped] of [
      ['a`b', '``a`b``'], ['`函数', '`` `函数 ``'], ['a``b', '```a``b```'], ['a`b\n第二行', '``a`b``\n`第二行`'],
    ] as const) {
      const el = { value: String(value), selectionStart: 0, selectionEnd: value.length as number }
      const tools = createFormatTools(() => el as HTMLTextAreaElement, (text, from, to) => {
        el.value = text
        el.selectionStart = from
        el.selectionEnd = to ?? from
      })
      tools.wrapSelection('`', '`')
      assert.equal(el.value, wrapped)
      tools.wrapSelection('`', '`')
      assert.equal(el.value, value)
    }
  })

  it('edits only real images when references repeat in a quoted sample or math', () => {
    const image = '![图](2026-01-01/a.jpg)'
    const prefix = '> ~~~\n> ' + image + '\n> ~~~\n> '
    const content = prefix + image + '\n$$\n' + image + '\n$$'
    const memo = { id: '1', content, tags: [], createdAt: '', updatedAt: '' }
    assert.equal(mapMemoImages(memo, () => 'b.jpg').content, prefix + '![图](b.jpg)\n$$\n' + image + '\n$$')
    assert.equal(resizeImage(content, 0, '2026-01-01/a.jpg', '图', 320)?.value,
      prefix + image + '{width=320}\n$$\n' + image + '\n$$')
    assert.equal(moveImage(liveRows(content), 0, 0, 2)?.value, prefix + '\n$$\n' + image + '\n$$\n' + image)
    assert.equal(imageRowKeys(liveRows(prefix.slice(0, -3))).size, 0)
  })
})

describe('Markdown fragments and protected text', () => {
  it('resolves local labels, including encoded Chinese, without matching other notes', () => {
    const targets = headingTargets<number>()
    targets.add(headingLabel('**项目** Progress！'), 1)
    targets.add('项目 Progress！', 2)
    targets.add('50%', 3)
    assert.equal(targets.find('#项目-progress'), 1)
    assert.equal(targets.find('#' + encodeURIComponent('项目 Progress！')), 1)
    assert.equal(targets.find('#50%'), 3)
    assert.equal(targets.find('./file.md#项目-progress'), undefined)
    assert.equal(headingTargets<number>().find('#项目-progress'), undefined)
  })

  it('protects the same tag in links, inline samples, quoted blocks and math', () => {
    const protectedText = [
      '[跳转](#进度)', '[文档](./docs.md#进度)', '`` a` #进度 ``', '> [!TIP]\n> ~~~js\n> #进度\n> ~~~',
      '$$\n\\text{#进度}\n$$', '$$\\text{#进度}$$',
    ].join('\n')
    const source = protectedText + '\n正文 #进度'
    assert.deepEqual(parseTags(protectedText), [])
    assert.deepEqual(parseTags(source), ['进度'])
    assert.equal(deleteTag(source, '进度'), protectedText + '\n正文')
    assert.deepEqual(documentHits(source, '进度').map(hit => hit.editable), [false, false, false, false, false, false, true])
    for (const hit of documentHits(protectedText, '进度')) assert.equal(tagFragmentAtCaret(source, hit.at + 2), null)
    assert.equal(tagFragmentAtCaret('[跳转](#进', 7), null)
  })

  it('still completes real tags and titles next to code or a math example', () => {
    for (const text of ['``a` [[词]] #进度``', '$x[[词]] #进度$']) {
      assert.equal(wikiFragment(text, text.indexOf('词') + 1), null)
      assert.equal(tagFragmentAtCaret(text, text.indexOf('度') + 1), null)
    }
    const text = '`` a` `` [[词]]'
    assert.equal(wikiFragment(text, text.indexOf('词') + 1)?.query, '词')
    assert.equal(tagFragmentAtCaret('$$x$$\n#进', 8)?.query, '进')
  })
})
