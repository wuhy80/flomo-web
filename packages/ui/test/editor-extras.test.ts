import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { imageSpans, markupOf, tokenizeInline } from '@flomo/core'
import { liveCaret, liveRows } from '../src/markdown-live.ts'
import { outlineField } from '../src/outline-display.ts'
import { resizeImage } from '../src/image-size.ts'
import { slashEdit, slashFragment, slashOptions } from '../src/slash-commands.ts'
import { highlight } from '../src/highlight.ts'

describe('slash commands', () => {
  it('accepts a fresh slash and Chinese and English searches on their own line', () => {
    assert.deepEqual(slashFragment('计划\n  ／任务', 8), { kind: '/', start: 5, query: '任务' })
    assert.equal(slashOptions('任务', false)[0]?.text, 'todo')
    assert.equal(slashOptions('H2', true)[0]?.text, 'h2')
    assert.equal(slashOptions('h', true)[0]?.text, 'h1')
    assert.equal(slashOptions('图片', false).length, 0)
    assert.equal(slashOptions('img', true)[0]?.text, 'image')
    assert.equal(slashOptions('', true).length, 11)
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
    const url = 'https://example.com/a?id=1'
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
