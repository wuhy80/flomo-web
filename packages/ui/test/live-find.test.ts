import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { documentHits } from '../src/markdown-document.ts'
import { liveRows } from '../src/markdown-live.ts'
import { findTextSource, liveFindRows } from '../src/live-find.ts'

describe('in-place Markdown search', () => {
  it('keeps matches at source offsets across blank lines, headings and fenced blocks', () => {
    const text = '## 讨论\n\n正文\n~~~\n讨论\n讨论\n~~~\n\n末行'
    const rows = liveRows(text)
    const hits = documentHits(text, '讨论')
    const search = liveFindRows(rows, { hits, index: 2 })!
    assert.equal(rows[search.first]?.line, 3)
    assert.equal(search.current, hits[2])
    assert.equal(search.current.editable, false)
    assert.equal(search.byLine.size, 2)
    assert.deepEqual(search.byLine.get(3)?.hits, hits.slice(1))
    const multi = liveFindRows(rows, { hits: documentHits(text, '讨论\n\n正文'), index: 0 })!
    assert.deepEqual([...multi.byLine.keys()], [0, 1, 2])
  })

  it('limits painting on dense results while locating hits beyond the first window', () => {
    const text = '笔记\n'.repeat(1050)
    const hits = documentHits(text, '笔记')
    const rows = liveRows(text)
    assert.equal(liveFindRows(rows, { hits, index: 499 })?.byLine.size, 500)
    assert.equal(liveFindRows(rows, { hits, index: 500 })?.byLine.has(500), true)
    assert.equal(liveFindRows(rows, { hits, index: 1049 })?.byLine.size, 50)
    assert.equal(liveFindRows(rows, { hits, index: -1 }), undefined)
    assert.equal(liveFindRows(liveRows('已替换'), { hits, index: 1049 }), undefined)
  })

  it('aligns visible labels without highlighting hidden URLs, aliases or attachment names', () => {
    const source = '💡 [[项目|项目]] [名称](https://example.org/名称) ![图片](image.png) 图片'
    const text = findTextSource(liveRows(source)[0]!)
    assert.equal(text.length, source.length)
    assert.equal(text.indexOf('项目'), source.lastIndexOf('项目'))
    assert.equal(text.indexOf('名称'), source.indexOf('名称'))
    assert.equal(text.lastIndexOf('名称'), source.indexOf('名称'))
    assert.equal(text.indexOf('图片'), source.lastIndexOf('图片'))
    const code = '~~~text\n[[项目|别名]]\n~~~'
    assert.equal(findTextSource(liveRows(code)[0]!).indexOf('项目'), code.indexOf('项目'))
  })
})
