import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { parseTags, type Memo } from '@flomo/core'
import { matchSource, replaceMatches } from '../src/document-search.ts'
import { applyPaint, changeLink, copyPaint, selectedLink } from '../src/inline-actions.ts'
import { protectMatches, protectedSourceSpans } from '../src/markdown-document.ts'
import { commandRank, commandUsage, slashOptions, templates, validSnippet } from '../src/slash-commands.ts'
import { suggestMemos, wikiOptions } from '../src/wiki-suggestions.ts'

describe('source find and replace', () => {
  it('uses literal matching by default, with case and selection bounds in UTF-16', () => {
    const request = { value: '😀A.* a.* A.*', query: 'a.*', regex: false, exact: false }
    assert.deepEqual(matchSource(request).ranges, [{ at: 2, end: 5 }, { at: 6, end: 9 }, { at: 10, end: 13 }])
    assert.deepEqual(matchSource({ ...request, exact: true }).ranges, [{ at: 6, end: 9 }])
    assert.deepEqual(matchSource({ ...request, bounds: { at: 3, end: 12 } }).ranges, [{ at: 6, end: 9 }])
  })
  it('skips empty matches, keeps Unicode code points whole, and reports invalid and excessive patterns', () => {
    const request = { value: '😀\nA', query: '.?', regex: true, exact: true }
    assert.deepEqual(matchSource(request).ranges, [{ at: 0, end: 2 }, { at: 3, end: 4 }])
    assert.deepEqual(matchSource({ ...request, query: '^' }).ranges, [])
    assert.ok(matchSource({ ...request, query: '(' }).error)
    assert.ok(matchSource({ ...request, value: 'a'.repeat(20001) }).error)
  })
  it('checks markup outside selection and only replaces editable matches with their true widths', () => {
    const value = '~~~\nabc\n~~~\na ab [abc](https://x) $ab$ [[a]] abc'
    const ranges = matchSource({ value, query: 'ab?c?', exact: false, regex: true, bounds: { at: 4, end: value.length } }).ranges
    const spans = protectedSourceSpans(value)
    const hits = protectMatches(ranges, spans)
    assert.deepEqual(hits.map(hit => hit.editable), [false, true, true, false, false, false, true])
    assert.deepEqual(replaceMatches(value, hits, '$1'), {
      next: '~~~\nabc\n~~~\n$1 $1 [abc](https://x) $ab$ [[a]] $1', caret: value.indexOf('a ab') + 2,
    })
    assert.equal(replaceMatches(value, hits.filter(h => !h.editable), ''), null)
    assert.equal(protectMatches([{ at: 12, end: 20 }], spans)[0]?.editable, false)
  })
})

describe('inline editing actions', () => {
  it('edits links at the caret, including nested URL parentheses, and removes only the link markup', () => {
    const value = '😀 [文字](https://example.org/a(b))。'
    const link = selectedLink(value, 13, 13)!
    assert.equal(link.existing, true)
    assert.equal(link.label, '文字')
    assert.equal(link.url, 'https://example.org/a(b)')
    assert.equal(changeLink(link, '新标签', '#标题')?.value, '😀 [新标签](#标题)。')
    assert.equal(changeLink(link, link.label)?.value, '😀 文字。')
    assert.equal(changeLink(link, '标签', 'javascript:invalid'), null)
    assert.equal(changeLink(link, '标签', 'https://'), null)
    assert.equal(changeLink(link, '[标签]', '#标题'), null)
    assert.equal(selectedLink(value, 0, 5), undefined)
    assert.equal(selectedLink('**文字** 后续', 2, 8), undefined)
    assert.equal(selectedLink('**文字** 后续', 0, 6)?.label, '**文字**')
    assert.equal(selectedLink('https://example.org', 5, 5)?.existing, false)
  })
  it('wraps a plain selection, without changing tables or fenced examples', () => {
    const value = '开始\n正文。'
    assert.equal(changeLink(selectedLink(value, 3, 5)!, '正文', 'https://example.org')?.value, '开始\n[正文](https://example.org)。')
    assert.equal(selectedLink('~~~\n正文\n~~~', 4, 6), undefined)
    assert.equal(selectedLink('|正文|例子|\n|---|---|\n|a|b|', 1, 3), undefined)
  })
  it('copies nested marks and avoids duplicate formatting, code and semantic references', () => {
    const paint = copyPaint('**==文字==**', 4, 6)
    assert.deepEqual(paint.map(mark => mark.open), ['**', '=='])
    assert.deepEqual(applyPaint('开头\n目标', 3, 5, paint), { value: '开头\n**==目标==**', caret: 7, selectionEnd: 9 })
    assert.equal(applyPaint('**目标**', 2, 4, paint)?.value, '**==目标==**')
    assert.equal(applyPaint('**==目标==**', 4, 6, paint), null)
    assert.equal(applyPaint('[[目标]]', 2, 4, paint), null)
    assert.equal(applyPaint('~~~\n目标\n~~~', 4, 6, paint), null)
    assert.deepEqual(copyPaint('[**标签**](https://example.org)', 3, 5), [])
  })
})

describe('command and template choices', () => {
  it('shares favorite, recent, and frequent order while keeping exact triggers first', () => {
    const usage = { favorites: ['/mathblock'], history: ['/code', '/h2', '/h1', '/quote', '/quote'] }
    assert.deepEqual(slashOptions('', true, [], usage).slice(0, 5).map(c => c.text), ['mathblock', 'code', 'h2', 'h1', 'quote'])
    assert.equal(commandRank(usage)('/quote').label, '常用')
    assert.equal(slashOptions('math', true, [], usage)[0]?.text, 'math')
    const custom = [{ key: 'Math', text: '自定义', name: '数学' }]
    assert.deepEqual(slashOptions('math', true, custom, usage).map(c => c.text), [':Math', 'mathblock'])
    assert.equal(slashOptions('', true, custom, { favorites: ['custom:math'], history: [] })[0]?.text, ':Math')
    assert.deepEqual(commandUsage(), { favorites: [], history: [] })
  })
  it('can save each built-in template as a single slash command', () => {
    assert.ok(templates.length >= 4)
    assert.ok(templates.every(t => validSnippet(t) && t.text.split('{光标}').length === 2))
  })
})

const memo = (content: string, id = 'source'): Memo => ({
  id, content, createdAt: '2026-01-02T12:00:00Z', updatedAt: '', tags: parseTags(content),
})

describe('memo suggestions and explicit wiki creation', () => {
  it('limits the memo picker and invalidates the cached label after edits', () => {
    const list = Array.from({ length: 12 }, (_, i) => memo('笔记' + i + '\nSubject', String(i)))
    assert.equal(suggestMemos('subject', list).length, 8)
    assert.equal(suggestMemos('', list, '0')[0]?.text, '@[1]')
    list[0]!.content = '修订\n主题'
    assert.equal(suggestMemos('主题', list)[0]?.label, '修订')
    assert.equal(suggestMemos('subject', list)[0]?.text, '@[1]')
  })
  it('offers insertion first and creation only for unresolved plain topics', () => {
    const list = [memo('项目'), memo('提到 [[项目]]', 'second')]
    const options = wikiOptions('项目', [], list, true, 'source')
    assert.deepEqual(options.map(o => o.detail), ['仅插入双链', '新建笔记并链接'])
    assert.ok(!('create' in options[0]!))
    assert.equal(wikiOptions('项目', [], list, true).some(o => 'create' in o), false)
    assert.equal(wikiOptions('项目', [], [], false).length, 0)
    for (const topic of ['', '项目|别名', '项目#^para', 'memo:source', 'a'.repeat(121)]) {
      assert.equal(wikiOptions(topic, [], [], true).some(o => 'create' in o), false)
    }
  })
})
