import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  insertSibling, moveBranch, outlineIndex, parseBlocks, readOutline, removeEmptyItem, toggleOutlineTask, writeOutline,
} from '../src/index.ts'

const date = '#日记/2026/12/25'
const body = (value: string) => readOutline(value).rows
const write = (rows: ReturnType<typeof body>) => writeOutline({ before: [], after: [], rows })

describe('outline editing', () => {
  it('round-trips mixed Markdown including the exact list markers and date', () => {
    for (const text of [
      '', date, '\n\n', date + '\n\n  ##  日程 ###\n\n第一段\n第二段\n  - [X]  内容  \n\t* 子项\n',
      '工作\n1) 备忘\n  - [ ]\n  + 子项\n\n---\n\n' + date,
      '```md\n# heading\n- [ ] no\n```\n> a\n> b\n| a |\n| --- |\n| x |\n',
      '```md\n- x\n' + date, '- 第一行  \n  第二行\n  - [x] 完成\n\n' + date,
    ]) assert.equal(writeOutline(readOutline(text, date)), text)
  })

  it('keeps fenced code, quotes and tables atomic under their headings', () => {
    const text = '# 计划\n```md\n- 不是节点\n```\n> a\n> b\n| a |\n| --- |\n| b |\n## 出行\n- 车票\n# 生活'
    const rows = body(text)
    assert.deepEqual(rows.map((r) => r.kind), ['heading', 'block', 'block', 'block', 'heading', 'list', 'heading'])
    assert.deepEqual(outlineIndex(rows).map((r) => r.parent), [-1, 0, 0, 0, 0, 4, -1])
    assert.equal(write(moveBranch(rows, 6, 0, 'before')!), '# 生活\n' + text.slice(0, -5))
  })

  it('moves entire branches and refuses nesting a parent in its descendant', () => {
    const rows = body('- A\n  - a\n    - [x] b\n- B\n  - c\n- C')
    assert.equal(moveBranch(rows, 0, 1, 'inside'), null)
    assert.equal(moveBranch(rows, 0, 2, 'after'), null)
    const nested = moveBranch(rows, 3, 0, 'inside')!
    assert.equal(write(nested), '- A\n  - a\n    - [x] b\n  - B\n    - c\n- C')
    assert.equal(write(moveBranch(nested, 3, 0, 'after')!), write(rows))
    assert.equal(write(moveBranch(rows, 0, 3, 'after')!), '- B\n  - c\n- A\n  - a\n    - [x] b\n- C')
    assert.equal(outlineIndex(rows)[0]?.done, 1)
    assert.equal(outlineIndex(rows)[0]?.end, 3)
  })

  it('makes a task sibling after descendants and keeps numbers in order', () => {
    const rows = body('9. [x] abc\n  - foo\n10. def')
    const added = insertSibling(rows, 0, 5, 1, 2)
    assert.equal(write(added), '9. [x] a\n  - foo\n10. [ ] c\n11. def')
    assert.equal(write(moveBranch(rows, 0, 2, 'after')!), '9. def\n10. [x] abc\n  - foo')
    assert.equal(write(moveBranch(rows, 2, 0, 'before')!), '9. def\n10. [x] abc\n  - foo')
  })

  it('keeps task hard breaks and nested children attached in both views', () => {
    const rows = body('- 备注\n  - 子任务')
    rows[0] = toggleOutlineTask({ ...rows[0]!, text: '甲\n乙' })
    const text = write(rows)
    assert.equal(text, '- [ ] 甲  \n  乙\n  - 子任务')
    assert.equal(body(text)[0]?.text, '甲\n乙')
    const parsed = parseBlocks(text)[0]
    assert.ok(parsed?.type === 'list')
    assert.equal(parsed.items[0]?.text, '甲\n乙')
    assert.equal(parsed.items[0]?.children?.items[0]?.line, 2)
  })

  it('keeps manual numbering across inserts, removals and reordering with children', () => {
    const original = '9. A\n  - a\n10. B\n11. C\n20. D\n21. E'
    const rows = body(original)
    const added = insertSibling(rows, 0, 7, 1, 1)
    assert.equal(write(added), '9. A\n  - a\n10. \n11. B\n12. C\n20. D\n21. E')
    assert.equal(write(removeEmptyItem(added, 2)), original)
    assert.equal(write(moveBranch(rows, 0, 3, 'after')!), '9. B\n10. C\n11. A\n  - a\n20. D\n21. E')
    assert.equal(write(moveBranch(rows, 3, 0, 'before')!), '9. C\n10. A\n  - a\n11. B\n20. D\n21. E')
    assert.equal(write(insertSibling(body('1. A\n2) B'), 0, 3, 1, 1)), '1. A\n2. \n2) B')
  })

  it('keeps a final date outside editable rows even with trailing newlines', () => {
    const text = '- 今日\n\n' + date + '\n\n'
    const doc = readOutline(text, date)
    assert.equal(doc.rows.length, 1)
    assert.equal(writeOutline(doc), text)
  })
})
