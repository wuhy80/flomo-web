import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { flattenTokens, imageSpans, markupOf, parseLinks, parseTags, tokenizeInline } from '@flomo/core'
import { inlineCodeSpans } from '../../core/src/inline.ts'
import { deleteTag } from '../../core/src/tags.ts'
import { documentHits } from '../src/markdown-document.ts'
import { inlineOffset, liveInline } from '../src/markdown-live.ts'

describe('inline code delimiters', () => {
  it('pairs entire runs of equal width on one line and preserves literal ticks', () => {
    const src = '甲 ``示例 ` 甲`` 乙 ````示例 ``` 乙```` 丙 ``未闭合`\n``'
    const ranges = inlineCodeSpans(src)
    assert.deepEqual(ranges.map(([a, b]) => src.slice(a, b)), ['``示例 ` 甲``', '````示例 ``` 乙````'])
    const tokens = tokenizeInline(src)
    assert.deepEqual(tokens.filter(t => t.type === 'code').map(t => t.value), ['示例 ` 甲', '示例 ``` 乙'])
    assert.equal(tokens.map(t => markupOf(t) ?? t.value).join(''), src)
    assert.deepEqual(inlineCodeSpans('\\`转义`'), [])
    assert.deepEqual(inlineCodeSpans('\\\\`内容`'), [[2, 6]])
    assert.deepEqual(inlineCodeSpans('`'.repeat(10000)), [])
  })

  it('preserves literal tags, links, and images during indexing and replacement', () => {
    const code = '``甲 ` #示例 [[示例]] ![图](a.png) ` 乙``'
    const src = code + ' #示例 [[外部]] ![图](b.png)'
    assert.deepEqual(parseTags(src), ['示例'])
    assert.deepEqual(parseLinks(src), ['外部'])
    assert.deepEqual(imageSpans(src), [[src.indexOf('![图](b'), src.length]])
    assert.equal(deleteTag(src, '示例'), code + ' [[外部]] ![图](b.png)')
    assert.deepEqual(documentHits(src, '示例').map(hit => hit.editable), [false, false, true])
    assert.deepEqual(parseTags('#外面' + code), ['外面'])
  })

  it('hides code delimiters from surrounding highlights, emphasis and links', () => {
    for (const src of ['_甲 ``_ #假`` 乙_', '==甲 ``== #假`` 乙==', '[甲 ``] #假`` 乙](https://a.com)']) {
      const tokens = tokenizeInline(src)
      assert.equal(tokens.length, 1, src)
      assert.equal(tokens[0]?.children?.[1]?.type, 'code', src)
      assert.deepEqual(parseTags(src), [], src)
    }
    assert.equal(tokenizeInline('*甲 $a*b$ 乙*')[0]?.children?.[1]?.type, 'math')
  })

  it('strips one symmetric space for display and keeps the exact UTF-16 source positions', () => {
    const src = '前 `` `🧭乙` `` 后文'
    const token = tokenizeInline(src)[1]!
    assert.equal(token.value, '`🧭乙`')
    assert.equal(markupOf(token), '`` `🧭乙` ``')
    assert.equal(tokenizeInline('``   ``')[0]?.value, '   ')
    assert.equal(tokenizeInline('`` 甲``')[0]?.value, ' 甲')
    assert.equal(inlineOffset(src, '前 `🧭'.length), src.indexOf('乙'))
    assert.equal(inlineOffset(src, '前 `🧭乙` 后'.length), src.indexOf('文'))
    assert.equal(liveInline(src, src.length)?.parts.at(-1)?.end, src.length)
  })
})

describe('nested bold and italic', () => {
  it('pairs both nesting orders, including shared delimiters and adjacent marks', () => {
    for (const [src, outer, inner] of [
      ['**加粗 *斜体* 继续**', 'strong', 'em'],
      ['*斜体 **加粗** 继续*', 'em', 'strong'],
      ['***同时***', 'em', 'strong'],
      ['***同时** 斜体*', 'em', 'strong'],
      ['***同时* 加粗**', 'strong', 'em'],
      ['**加粗 *斜体***', 'strong', 'em'],
      ['*斜体 **加粗***', 'em', 'strong'],
    ] as const) {
      const tokens = tokenizeInline(src)
      assert.equal(tokens.length, 1, src)
      assert.equal(tokens[0]?.type, outer, src)
      assert.ok(tokens[0]?.children?.some(t => t.type === inner), src)
      assert.equal(markupOf(tokens[0]!), src)
    }
    assert.deepEqual(tokenizeInline('**甲***乙* **丙**').map(t => t.type), ['strong', 'em', 'text', 'strong'])
  })

  it('keeps escaped stars and code literal inside emphasis and indexes real marks only', () => {
    const src = '**前 \\* ``** ` #代码`` *#正文 [[链接]]* 后**'
    const tokens = tokenizeInline(src)
    assert.equal(tokens.length, 1)
    assert.equal(markupOf(tokens[0]!), src)
    assert.deepEqual(parseTags(src), ['正文'])
    assert.deepEqual(parseLinks(src), ['链接'])
    assert.deepEqual(flattenTokens(tokens).filter(t => t.type === 'code').map(t => t.value), ['** ` #代码'])
    assert.deepEqual(documentHits(src, '代码').map(hit => hit.editable), [false])
    assert.equal(inlineOffset(src, '前 * ** ` #代'.length), src.indexOf('码'))
  })

  it('maps protected source ranges and caret positions across triple delimiters', () => {
    const src = '***甲 ``乙 ` 丙`` ![图](a.png) 丁*** 后文'
    assert.deepEqual(imageSpans(src), [[src.indexOf('!'), src.indexOf(' 丁')]])
    assert.equal(inlineOffset(src, '甲 乙 ` '.length), src.indexOf('丙'))
    assert.equal(inlineOffset(src, '甲 乙 ` 丙  丁 后'.length), src.indexOf('文'))
    assert.equal(deleteTag('***#删除*** 文字', '删除'), '文字')
  })
})
