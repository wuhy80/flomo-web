import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { flattenTokens, markupOf, parseTags, tokenizeInline } from '@flomo/core'
import { clearFormatting, createFormatTools, selectionPair } from '../src/format-tools.ts'
import { inlineOffset, liveInline } from '../src/markdown-live.ts'
import { cleanPaste, tidyMarkdown } from '../src/smart-edit.ts'

function toolbar(value: string, selected: string) {
  const start = value.indexOf(selected)
  assert.notEqual(start, -1)
  const field = { value, selectionStart: start, selectionEnd: start + selected.length }
  const tools = createFormatTools(() => field as HTMLTextAreaElement, (value, from, to = from) => {
    Object.assign(field, { value, selectionStart: from, selectionEnd: to })
  })
  return { field, wrap: (marker: string) => tools.wrapSelection(marker, marker === '<u>' ? '</u>' : marker) }
}

describe('selection-aware Markdown formatting', () => {
  it('toggles an entire existing mark for partial text and partially selected delimiters', () => {
    for (const partial of ['成都', '**成都', '*成都', '都', '都市**', '都市*', '**成都市**']) {
      const { field, wrap } = toolbar('后来**成都市**下雪了', partial)
      const choice = selectionPair(field.value, field.selectionStart, field.selectionEnd, '**', '**')
      assert.ok(choice.wrappedInside || choice.wrappedOutside)
      wrap('**')
      assert.equal(field.value, '后来成都市下雪了')
      assert.deepEqual([field.selectionStart, field.selectionEnd], [2, 5])
      wrap('**')
      assert.equal(field.value, '后来**成都市**下雪了')
    }
  })
  it('nests another style around visible text without stranding half a delimiter', () => {
    for (const partial of ['成都', '*成都', '**成都']) {
      const { field, wrap } = toolbar('**成都市**', partial)
      wrap('*')
      const [strong] = tokenizeInline(field.value)
      assert.equal(strong?.type, 'strong')
      assert.equal(strong?.children?.[0]?.type, 'em')
      assert.equal(strong?.children?.[0]?.value, '成都')
      wrap('*')
      assert.equal(field.value, '**成都市**')
    }
    const { field, wrap } = toolbar('看**计划**图', '划**图')
    wrap('**')
    assert.equal(field.value, '看**计划图**')
  })
  it('retains the original source spelling outside a selection and handles nested styles', () => {
    const { field, wrap } = toolbar('_文字_ **重点 _成都_ 市**', '都')
    wrap('*')
    assert.equal(field.value, '_文字_ **重点 成都 市**')
    wrap('**')
    assert.equal(field.value, '_文字_ 重点 成都 市')
    assert.equal(clearFormatting('前 **粗 *斜* 字** 后', 7, 8)?.value, '前 粗 斜 字 后')
  })
  it('toggles both edges of a multiline selection and skips the list markers', () => {
    const { field, wrap } = toolbar('- **成都市**\n- **上海市**', '都市**\n- **上海')
    wrap('**')
    assert.equal(field.value, '- 成都市\n- 上海市')
    wrap('**')
    assert.equal(field.value, '- **成都市**\n- **上海市**')
    const plain = toolbar('第一行\n 第二行   ', '一行\n 第二行   ')
    plain.wrap('**')
    assert.equal(plain.field.value, '第**一行**\n **第二行**   ')
  })
  it('clears only presentation marks and preserves literal examples, links, references and structure', () => {
    const protectedSource = [
      '[**文字**](https://example.org/a)', '[[计划|**图**]]', '![**图**](img.png)', '`**代码**`', '$a**b$', '[^注]',
      '~~~md', '**示例**', '~~~', '名称 | 金额', '--- | ---', '**示例** | 3',
    ].join('\n')
    const source = '# **标题**\n- [x] <u>~~计划~~</u> ==红== x^2^ H~2~O\n' + protectedSource
    const edit = clearFormatting(source, 0, source.length)!
    assert.equal(edit.value, '# 标题\n- [x] 计划 红 x2 H2O\n' + protectedSource)
    assert.deepEqual([edit.caret, edit.selectionEnd], [0, edit.value.length])
    assert.equal(clearFormatting(edit.value, 0, edit.value.length), null)
    assert.deepEqual(clearFormatting('**甲**\n**乙**', 3, 3), { value: '甲\n**乙**', caret: 1, selectionEnd: 1 })
  })
  it('preserves superscripts, subscripts, strike, literal escapes, math, ids and footnotes', () => {
    const source = 'x^2^ H~2~O ~~H~2~O~~ \\^abc^ [^1] `x^2^` $y^2$ [[标题#^段落]] #化学'
    const tokens = tokenizeInline(source)
    assert.equal(tokens.map(t => markupOf(t) ?? t.value).join(''), source)
    assert.deepEqual(flattenTokens(tokens).filter(t => t.type !== 'text').map(t => t.type),
      ['sup', 'sub', 'strike', 'sub', 'footnote', 'code', 'math', 'link', 'tag'])
    assert.deepEqual(parseTags(source), ['化学'])
    assert.equal(inlineOffset('x^2^ H~2~O', 6), 10)
    assert.equal(liveInline('a^bb^', 0)?.parts[1]?.token.type, 'sup')
    for (const marker of ['~', '^']) {
      const { field, wrap } = toolbar('H2O', '2')
      wrap(marker)
      assert.equal(field.value, 'H' + marker + '2' + marker + 'O')
      wrap(marker)
      assert.equal(field.value, 'H2O')
    }
  })
})

describe('Markdown cleanup commands', () => {
  it('adds Han/Latin spacing and Chinese punctuation to selected prose only', () => {
    const value = '标题2\n- [x] 使用Web3版本,完成. 有2.5个\n最后3天'
    const start = value.indexOf('使用')
    const edit = tidyMarkdown(value, start, value.indexOf('\n最后'), 'chinese')!
    assert.equal(edit.value, '标题2\n- [x] 使用 Web3 版本，完成。 有 2.5 个\n最后3天')
    assert.equal(edit.value.slice(edit.caret, edit.selectionEnd), '使用 Web3 版本，完成。 有 2.5 个')
    assert.equal(tidyMarkdown(edit.value, edit.caret, edit.selectionEnd!, 'chinese'), null)
  })
  it('does not change links, tags, dates, equations, galleries or literal examples', () => {
    const example = [
      '`正文2` $字3$ ![图4](img.png) [内容2](https://example.org/a) [[主题3]] #周报2 #日记/2026/10/18',
      '~~~', '文档3', '', '', '~~~', '> $$x^2 + 字2$$',
      '主题 | 数值', '--- | ---', '值3 | 2', '<!--flomo-gallery:2:8-->', '![图4](a.png)', '![图2](b.png)', '<!--/flomo-gallery-->',
    ].join('\n')
    assert.equal(tidyMarkdown(example, 0, 0, 'chinese'), null)
    assert.equal(tidyMarkdown(example, 0, 0, 'blank'), null)
    assert.equal(tidyMarkdown('文1\n' + example + '\n\n\n\n新2', 3, 3, 'blank')?.value, '文1\n' + example + '\n\n新2')
  })
  it('removes only tracking fields and invisible spaces and retains URL spelling, signatures and emoji', () => {
    const url = 'https://e.org/a?utm_source=wx&x=a%20b&x=1+2&fbclid=3#frag'
    const original = 'https://e.org/a?x=a%20b&x=1+2#frag'
    const signed = 'https://example.org/?sig=a&gclid=3'
    const preserved = '`' + url + '` ![图](' + url + ') ' + signed
    const source = '你\u200b好\ufeff 👨‍👩‍👧\n' + url + '\n[网页](' + url + ')\n' + preserved
    assert.equal(cleanPaste(source), '你好 👨‍👩‍👧\n' + original + '\n[网页](' + original + ')\n' + preserved)
    assert.equal(cleanPaste('https://example.org/?utm_source=x#p'), 'https://example.org/#p')
    assert.equal(cleanPaste('https://example.org/?utm_source=x\u200b正文'), 'https://example.org/ 正文')
    assert.equal(cleanPaste('正常文本'), '正常文本')
  })
})
