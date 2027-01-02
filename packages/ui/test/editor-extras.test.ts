import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { imageSpans, markupOf, parseBlocks, parseLinks, parseTags, tokenizeInline } from '@flomo/core'
import { liveCaret, liveRows } from '../src/markdown-live.ts'
import { outlineField } from '../src/outline-display.ts'
import { resizeImage } from '../src/image-size.ts'
import { slashEdit, slashFragment, slashOptions } from '../src/slash-commands.ts'
import { footnotes, insertFootnote } from '../src/footnotes.ts'
import { documentHits } from '../src/markdown-document.ts'
import { defaultKeys, formatKey, markdownKeys } from '../src/markdown-keys.ts'
import { highlight } from '../src/highlight.ts'
import { suggestWiki } from '../src/wiki-suggestions.ts'

describe('slash commands', () => {
  it('preserves paragraph source positions when rendering footnotes', () => {
    const positions = new Map()
    const blocks = parseBlocks('前文\n[^来源]: 脚注\n续写\n\n下一段', positions)
    const rendered = footnotes(blocks, positions)
    const paragraph = rendered.parts.find(part => part.type === 'paragraph' && part.text === '续写')
    assert.ok(paragraph)
    assert.equal(positions.get(paragraph), 2)
  })

  it('suggests a readable block embed while retaining its exact id', () => {
    const memo = {
      id: 'source', content: '主题\n\n有用的一段 ^paragraph-one', tags: [],
      createdAt: '2026-02-01T10:00:00Z', updatedAt: '2026-02-01T10:00:00Z',
    }
    assert.equal(suggestWiki('memo:source#^', [], [memo])[0]?.text,
      '[[memo:source#^paragraph-one|有用的一段]]')
  })
  it('accepts a fresh slash and Chinese and English searches on their own line', () => {
    assert.deepEqual(slashFragment('计划\n  ／任务', 8), { kind: '/', start: 5, query: '任务' })
    assert.equal(slashOptions('任务', false)[0]?.text, 'todo')
    assert.equal(slashOptions('H2', true)[0]?.text, 'h2')
    assert.equal(slashOptions('h', true)[0]?.text, 'h1')
    assert.equal(slashOptions('图片', false).length, 0)
    assert.equal(slashOptions('img', true)[0]?.text, 'image')
    assert.equal(slashOptions('', true).length, 21)
    assert.equal(slashOptions('callout', true).length, 7)
    assert.deepEqual(slashEdit('/tip', 4, 'tip'), { value: '> [!TIP]\n> ', caret: 11 })
  })
  it('ignores paths, dates, prose, tags, code samples and partial lines', () => {
    for (const text of ['https://a/', '2026/12', '段落 /', '#日记/今天', '/tmp/file', '```py\n/quote']) {
      assert.equal(slashFragment(text, text.length), null, text)
    }
    assert.equal(slashEdit('/todo后文', 5, 'todo'), null)
    assert.equal(slashEdit('/todo', 5, 'unknown'), null)
  })
  it('keeps list indentation and the next line, and places the caret inside a fence', () => {
    assert.deepEqual(slashEdit('  /todo\n尾', 7, 'todo'), { value: '  - [ ] \n尾', caret: 8 })
    assert.deepEqual(slashEdit('  /code\n尾', 7, 'code'), { value: '```\n\n```\n尾', caret: 4 })
    assert.deepEqual(slashEdit('/hr', 3, 'hr'), { value: '---\n', caret: 4 })
    assert.deepEqual(slashEdit('/h2', 3, 'h2'), { value: '## ', caret: 3 })
  })
})

describe('inline formulas and footnotes', () => {
  it('keeps escaped dollars, monetary amounts, code and Markdown link labels literal', () => {
    for (const source of ['预算 $5 到 $10', '`$x$`', '\\$x$', '$$x$$', '$ x $', '$x\ny$']) {
      assert.equal(tokenizeInline(source).some(t => t.type === 'math'), false, source)
    }
    const line = '公式 $a+\\$b$ 与说明[^注]'
    const tokens = tokenizeInline(line)
    assert.deepEqual(tokens[1], { type: 'math', value: 'a+\\$b' })
    assert.deepEqual(tokens.at(-1), { type: 'footnote', value: '注' })
    assert.equal(tokens.map(t => markupOf(t) ?? t.value).join(''), line)
    assert.equal(tokenizeInline('[^注](https://example.com)')[0]?.type, 'mdlink')
  })
  it('keeps citations distinct from tags and absolute-value bars inside the same cell', () => {
    assert.deepEqual(parseTags('#读书[^来源]'), ['读书'])
    assert.deepEqual(tokenizeInline('#读书[^来源]')[1], { type: 'footnote', value: '来源' })
    const table = parseBlocks('|公式|例子|\n|---|---|\n|$|x|$|$|a-b|$|')[0]
    assert.ok(table?.type === 'table')
    assert.deepEqual(table.rows, [['$|x|$', '$|a-b|$']])
  })

  it('treats math and identifiers as searchable but protected source', () => {
    const note = '$#tag [[文档]] ![a](a.png)$ [^文档]\n[^文档]: 文档 #正文'
    assert.deepEqual(parseTags(note), ['正文'])
    assert.deepEqual(parseLinks(note), [])
    assert.deepEqual(imageSpans(note), [])
    assert.deepEqual(documentHits(note, '文档').map(h => h.editable), [false, false, false, true])
    const source = '甲 $x^2$ 乙[^注]'
    const row = liveRows(source)[0]!
    assert.equal(liveCaret(row, 3), source.indexOf(' 乙'))
    assert.equal(liveCaret(row, 5), source.indexOf('[^注]'))
    assert.equal(liveCaret(row, 9), source.length)
  })
  it('uses first-reference order across blocks and avoids code and escaped definitions', () => {
    const text = '`[^a]` \\[^a] [^missing]\n- **词[^b]**\n|表|\n|---|\n|[^a]|\n~~~\n[^x]: 样例\n~~~\n[^a]: 甲\n[^b]: 乙\n[^a]: 另一条'
    const { definitions, parts, references } = footnotes(parseBlocks(text))
    assert.deepEqual([...references], ['missing', 'b', 'a'])
    assert.deepEqual([...definitions.values()].map(n => [n.number, n.text]), [[2, '甲'], [1, '乙']])
    assert.deepEqual(parts.at(-1), { type: 'paragraph', text: '[^a]: 另一条' })
  })
  it('inserts a unique reference with space for a definition and preserves unfinished samples', () => {
    const body = '结论[^1]\n下一行\n~~~\n原样'
    const next = insertFootnote(body, body.indexOf('\n原样') - 4)!
    assert.equal(next.value, '结论[^1]\n下一行[^2]\n\n[^2]: \n~~~\n原样')
    assert.equal(next.value.slice(next.caret), '\n~~~\n原样')
    assert.equal(insertFootnote(body, body.length), null)
    assert.equal(insertFootnote('当天\n#日记/2026/12/25', 2)?.value, '当天[^1]\n\n[^1]: \n#日记/2026/12/25')
    assert.deepEqual(slashEdit('/mathblock\n下一行', 10, 'mathblock'), { value: '$$\n\n$$\n下一行', caret: 3 })
    assert.deepEqual(slashEdit('/math', 5, 'math'), { value: '$$', caret: 1 })
    assert.deepEqual(slashEdit('/fn', 3, 'footnote'), { value: '[^1]\n\n[^1]: ', caret: 12 })
  })
})

describe('Markdown shortcut preferences', () => {
  it('handles Ctrl or Cmd and preserves browser, app and clipboard shortcuts', () => {
    const event = { ctrlKey: true, metaKey: false, altKey: false, shiftKey: false, key: 'b' }
    assert.equal(formatKey(event), 'B')
    assert.equal(formatKey({ ...event, ctrlKey: false, metaKey: true, shiftKey: true }), 'Shift+B')
    assert.equal(formatKey({ ...event, ctrlKey: false }), '')
    for (const key of ['v', 'z', 'a', 'k', 'f', 'h', 's', 'o', 'Tab', 'Enter']) assert.equal(formatKey({ ...event, key }), '')
  })
  it('ignores corrupt or conflicting assignments and supports clearing a key', () => {
    const load = (saved: unknown) => markdownKeys({ preference: <T>() => saved as T })
    assert.deepEqual(load({ mark: 'S', bold: 'D' }), { ...defaultKeys, mark: '', bold: 'D' })
    assert.deepEqual(load({ mark: 'O', bold: 'D' }), { ...defaultKeys, mark: '', bold: 'D' })
    assert.deepEqual(load({ mark: 'B' }), defaultKeys)
    assert.deepEqual(load({ code: 'C' }), defaultKeys)
    assert.deepEqual(load({ bold: 23 }), defaultKeys)
    assert.deepEqual(load({ bold: '', wiki: 'B' }), { ...defaultKeys, bold: '', wiki: 'B' })
  })
})

describe('image display width', () => {
  const ref = '2026-12-26/abc.jpg'
  const raw = '![散步](' + ref + ')'
  const sized = raw + '{width=320}'
  it('preserves the ref, alt text, source spelling and outline cursor stops', () => {
    const token = tokenizeInline(sized)[0]!
    assert.deepEqual(token, { type: 'image', url: ref, value: '散步', width: 320 })
    assert.equal(markupOf(token), sized)
    assert.deepEqual(imageSpans(sized), [[0, sized.length]])
    assert.equal(outlineField('甲' + sized + '乙').text, '甲▧乙')
    assert.equal(liveCaret(liveRows(sized + '尾巴')[0]!, 1), sized.length + 1)
    assert.equal(tokenizeInline(raw + '{width=0}')[1]?.value, '{width=0}')
  })
  it('resizes the requested occurrence, ignoring code and leaving the caret after the image', () => {
    const prefix = '`' + raw + '`\n```\n' + raw + '\n```\n' + raw + ' '
    const text = prefix + raw + '余文'
    const edit = resizeImage(text, 1, ref, '散步', 320)!
    assert.equal(edit.value, prefix + sized + '余文')
    assert.equal(edit.position(prefix.length), prefix.length)
    assert.equal(edit.position(text.length), edit.value.length)
    assert.equal(resizeImage(edit.value, 1, ref, '散步')!.value, text)
    assert.equal(resizeImage(text, 1, 'other.jpg', '散步', 100), null)
    assert.equal(resizeImage(text, 2, ref, '散步', 320), null)
    assert.equal(resizeImage(text, 1, ref, '散步', NaN), null)
  })
  it('handles remote images within nested markup and repeated changes', () => {
    const url = 'https://example.com/a_(b)?id=1'
    const source = '**![图](' + url + '){width=100}**'
    const edit = resizeImage(source, 0, url, '图', 240)!
    assert.equal(edit.value, source.replace('100', '240'))
    assert.equal(edit.position(source.length), source.length)
  })
})

describe('fenced code', () => {
  it('uses explicit languages, aliases, and automatic detection', () => {
    const code = 'function square(x) { return x * x }'
    assert.ok(highlight(code, 'JS title')?.children.some((n) => n.type === 'element'))
    assert.ok(highlight('def run():\n    print("hi")', 'python'))
    assert.ok(highlight('SELECT id, name FROM readers WHERE id = 15 ORDER BY name', '')?.data?.language)
  })
  it('returns plain text fallback for unknown languages, empty blocks and very large snippets', () => {
    assert.equal(highlight('hello', 'not-a-language'), null)
    assert.equal(highlight('   ', 'ts'), null)
    assert.equal(highlight('a'.repeat(6001), ''), null)
    assert.equal(highlight('a'.repeat(50001), 'js'), null)
  })
})
