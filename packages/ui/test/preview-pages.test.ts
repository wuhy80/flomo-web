import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { parseBlocks, type ListItem } from '@flomo/core'
import { updateDocument } from '../src/markdown-document.ts'
import { previewPages } from '../src/preview-pages.ts'

function render(value: string) {
  const pages = previewPages(value, updateDocument(value).rows)
  assert.equal(pages.map(p => p.content).join('\n'), value)
  const combined = pages.flatMap(({ content, firstLine }) => {
    function relocate(item: ListItem) {
      item.line += firstLine
      item.children?.items.forEach(relocate)
    }
    const blocks = parseBlocks(content)
    for (const block of blocks) if (block.type === 'list') block.items.forEach(relocate)
    return blocks
  })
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

  it('keeps whole-document targets and continuous lists in one scope', () => {
    for (const text of ['[跳转](#结尾)\n\n' + prose + '## 结尾', '引用[^a]\n\n' + prose + '[^a]: 注释',
      '- [ ] 任务\n'.repeat(240), '短笔记']) {
      assert.deepEqual(render(text), [{ firstLine: 0, content: text }])
    }
  })
})
