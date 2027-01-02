import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { updateDocument } from '../src/markdown-document.ts'
import { liveRows, shortItem } from '../src/markdown-live.ts'

const intro = '## 开头\n\n正文\n\n'.repeat(24)
const ending = '\n\n## 结尾\n\n正文\n\n1. 尾项'

function edit(initial: string, part: string, text: string, local = true) {
  const before = updateDocument(intro + initial + ending)
  const at = intro.length + initial.indexOf(part)
  assert.ok(at >= intro.length)
  const next = before.value.slice(0, at) + text + before.value.slice(at + part.length)
  const actual = updateDocument(next, before, at + text.length)
  assert.deepEqual(actual, updateDocument(next))
  if (local) assert.equal(actual.rows[0], before.rows[0])
  assert.deepEqual(before, updateDocument(before.value))
}

describe('incremental live Markdown', () => {
  it('updates one ordinary task without rebuilding a continuous list or confusing item syntax', () => {
    const before = updateDocument('1. [ ] 普通行\n  - 子项\n'.repeat(200))
    const at = before.rows[121]!.end
    const text = before.value.slice(0, at) + '编辑' + before.value.slice(at)
    const next = updateDocument(text, before, at + 2)
    assert.deepEqual(next, updateDocument(text))
    assert.equal(next.rows[100], before.rows[100])
    assert.equal(next.prose, before.prose)
    edit('1. [ ] 待办', '[ ]', '[x]')
    edit('- [ ] 待办\n  下一行', '待办', '待办  ')
    edit('- 普通', '普通', '- -')
    edit('- 普通', '- ', '## ')
    edit('- 普通', '普通', '[ ] 任务')
  })
  it('rebuilds changed headings and offsets for later sections', () => {
    edit('## 旧标题\n正文', '旧标题', '新标题 💡\n\n### 子标题')
    edit('1. 项目\n2. 继续', '2. 继续', '## 新增')
    edit('## 删除\n正文', '## 删除\n', '')
  })
  it('rechecks the surrounding list, quote, gallery and table boundaries', () => {
    edit('- [ ] 计划  \n续行', '续行', '  续行')
    edit('> 一\n\n> 二', '\n\n', '\n')
    edit('|甲|乙|\n正文\n|一|二|', '正文', '|---|---|')
    edit('|甲|乙|\n|---|---|\n|一|二|', '|---|---|', '')
    edit('<!--flomo-gallery:2:8-->\n![](https://a.com/a.svg)\n<!--/flomo-gallery-->', 'a.svg)',
      'a.svg)\n![](https://a.com/b.svg)')
  })
  it('keeps complete fences local and handles edits that cross old block boundaries', () => {
    edit('~~~js\n\nlet a\n~~~', 'let a', 'let variable = 42')
    edit('待编写', '待编写', '~~~js\n\nlet a\n~~~')
    edit('一\n\n二\n\n三', '一\n\n二\n\n三', '合并')
    edit('~~~js\nlet a\n~~~', 'a\n~~~', 'a', false)
    edit('正文', '正文', '$$', false)
  })
  it('retains the exact final newline and can recover from a stale caret', () => {
    const before = updateDocument(intro)
    for (const value of [intro + '## 新章\n', intro.slice(0, -2), '## 改动\n' + intro]) {
      assert.deepEqual(updateDocument(value, before, value.length), updateDocument(value))
    }
  })
})

describe('fixed-height Markdown placeholders', () => {
  it('groups short tasks, list items and ordinary single-line quotes', () => {
    const items = liveRows('- [ ] 待办\n7. [x] **完成**\n2. 说明\n> 短引用')
    assert.deepEqual(items.map(row => shortItem(row, 16)), ['task', 'task', 'list', 'quote'])
  })
  it('excludes wrapped, stateful and multiline rows', () => {
    for (const source of ['- [ ] 很长的待办事项', '  - 子项', '## 章节', '- 项目  \n  续行',
      '> 一\n> 二', '> [!TIP]', '> $x$', '- ![](https://a.com/b.png)', '~~~js\n~~~']) {
      assert.equal(shortItem(liveRows(source)[0]!, source.startsWith('- [ ]') ? 5 : 120), undefined)
    }
  })
})
