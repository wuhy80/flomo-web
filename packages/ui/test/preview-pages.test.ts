import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { parseBlocks, type Block, type ListItem } from '@flomo/core'
import { footnotes } from '../src/footnotes.ts'
import { updateDocument } from '../src/markdown-document.ts'
import { previewDocument, previewPages } from '../src/preview-pages.ts'

function render(value: string) {
  const pages = previewPages(value, updateDocument(value).rows)
  assert.equal(pages.map(p => p.content).join('\n'), value)
  const combined: Block[] = []
  for (const { content, firstLine, list, continuation } of pages) {
    function relocate(item: ListItem) {
      item.line += firstLine
      item.children?.items.forEach(relocate)
    }
    const blocks = parseBlocks(content)
    for (const block of blocks) if (block.type === 'list') block.items.forEach(relocate)
    if (list) {
      assert.equal(blocks.length, 1)
      assert.ok(blocks[0]?.type === 'list' && blocks[0].ordered === (list === 'ol'))
    }
    if (continuation) {
      const parent = combined.at(-1)
      assert.ok(parent?.type === 'list' && blocks[0]?.type === 'list' && parent.ordered === blocks[0].ordered)
      parent.items.push(...blocks[0].items)
    } else combined.push(...blocks)
  }
  assert.deepEqual(combined, parseBlocks(value))
  return pages
}

describe('split Markdown preview', () => {
  const prose = Array.from({ length: 180 }, (_, i) => '段落 ' + i + '\n\n').join('')
  it('preserves source lines and keeps independent paragraphs reusable', () => {
    const pages = render(prose)
    assert.ok(pages.length > 5)
    const next = render(prose.replace('段落 93', '段落 增补'))
    assert.equal(pages.filter((p, i) => p.content !== next[i]?.content).length, 1)
  })

  it('only splits at real blank lines outside multiline structures', () => {
    const blocks = [
      '```js\n示例\n\n- [ ] 代码\n```',
      '> [!NOTE]\n> ~~~ts\n> \n> 代码\n> ~~~',
      '- [ ] 外层\n  - [x] 内层\n- [ ] 换行  \n  继续',
      '| 甲 | 乙 |\n| --- | --- |\n| 数据 | 内容 |',
      '$$\na^2\n\n+ b^2\n$$', '第一行  \n第二行', '<!--flomo-gallery:2:8-->\n![a](a.png)\n![b](b.png)\n<!--/flomo-gallery-->',
    ]
    for (const block of blocks) {
      const text = '正文\n\n'.repeat(23) + block + '\n\n- [ ] 真正的任务\n\n' + prose
      assert.ok(render(text).length > 1)
      render(text.replace('正文', '新增行\n正文'))
    }
    render(prose + '~~~\n' + prose)
  })

  it('keeps citations, source duplicates and target order across reused pages', () => {
    const source = '[跳转](#结尾) 引用[^b] 和 [^a]\n\n' + prose +
      '[^a]: 注释\n\n    第二段\n\n## 结尾\n\n' + prose + '[^a]: 第二个定义\n[^b]: 说明\n## 结尾'
    assert.ok(render(source).length > 4)
    const before = previewDocument(source, updateDocument(source).rows)
    assert.deepEqual(before.headings.map(h => h.title), ['结尾', '结尾'])
    const expected = footnotes(parseBlocks(source))
    assert.deepEqual(before.notes.definitions, expected.definitions)
    assert.deepEqual(before.notes.references, expected.references)
    const edit = source.replace('段落 86', '改写一行')
    const after = previewDocument(edit, updateDocument(edit).rows, before)
    assert.equal(after.pages.filter((p, i) => p.parsed !== before.pages[i]?.parsed).length, 1)
    assert.equal(after.headings, before.headings)
    assert.equal(after.notes, before.notes)
    const first = edit.replace('引用[^b]', '引用[^a]')
    const reordered = previewDocument(first, updateDocument(first).rows, after)
    assert.equal(reordered.notes.definitions.get('a')?.number, 1)
    assert.equal(before.notes.definitions.get('a')?.number, 2)
    assert.equal(reordered.pages.at(-1)?.parsed, after.pages.at(-1)?.parsed)
    const deleted = first.replace('[^a]: 注释', '普通内容')
    const moved = previewDocument(deleted, updateDocument(deleted).rows, reordered)
    assert.equal(moved.notes.definitions.get('a')?.text, '第二个定义')
  })

  it('never splits a continuation even if the first line lands on a page boundary', () => {
    for (const indent of ['    ', '\t', '   \t']) {
      const value = '行\n\n'.repeat(23) + '[^n]: 第一段\n\n\n' + indent + '第二段\n\n[^z]: 结尾\n\n' + prose
      const document = previewDocument(value, updateDocument(value).rows)
      assert.equal(document.notes.definitions.get('n')?.text, '第一段\n\n第二段')
    }
  })

  it('preserves horizontal rules, indented items and ambiguous table starts exactly at list boundaries', () => {
    for (const middle of ['- - -', '* * *', '  - - -', '    - - -', '- | -\n- | -', '- | -\n|---|---|']) {
      render('- 前半\n'.repeat(96) + middle + '\n' + '- 后半\n'.repeat(96))
    }
  })

  it('keeps nested branches intact and reuses other chunks of the same list', () => {
    assert.deepEqual(render('短笔记'), [{ firstLine: 0, content: '短笔记' }])
    for (const mark of ['1.', '*', '  5)']) {
      const items = Array.from({ length: 240 }, (_, i) =>
        mark + ' [ ] 任务' + i + '  \n    继续\n    - [x] 子项\n      1. 子项').join('\n')
      const source = '## 待办\n' + items + '\n## 结尾\n\n正文'
      assert.ok(render(source).filter(p => p.continuation).length > 5)
      const before = previewDocument(source, updateDocument(source).rows)
      const next = source.replace('任务125', '改动')
      const after = previewDocument(next, updateDocument(next).rows, before)
      assert.equal(after.pages.filter((p, i) => p.parsed !== before.pages[i]?.parsed).length, 1)
      const added = next.replace('改动', '改动\n' + mark + ' 新增项')
      const inserted = previewDocument(added, updateDocument(added).rows, after)
      assert.equal(inserted.pages.filter((p, i) => p.parsed !== after.pages[i]?.parsed).length, 1)
      assert.equal(inserted.pages.at(-1)!.firstLine, after.pages.at(-1)!.firstLine + 1)
      const removed = previewDocument(next, updateDocument(next).rows, inserted)
      assert.equal(removed.pages.filter((p, i) => p.parsed !== inserted.pages[i]?.parsed).length, 1)
    }
    render('- 项目\n'.repeat(88) + '  1. 子项\n  - 改为无序列表\n' + '- 末段\n'.repeat(88))
  })
})
