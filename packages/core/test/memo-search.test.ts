import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { compileMemoSearch, parseTags, searchMemos, type Memo } from '../src/index.ts'

function note(id: string, content: string, date = 3): Memo {
  const createdAt = new Date(2026, 0, date, 12).toISOString()
  return { id, content, tags: parseTags(content), createdAt, updatedAt: createdAt }
}
const corpus = [
  note('1', '会议纪要\n项目 A 初稿\n- 周会\n  - [x] 核对预算 #Work/小组', 4),
  note('2', '会议纪要 #工作\n![图](https://example.com/demo.jpg)', 3),
  note('3', '出差 预算\n开支 | 金额\n--- | ---\n餐费 | 100\n#work', 2),
  note('4', '出差记录\n项目 b\n确认草稿\n#workshop', 1),
]
const ids = (q: string) => searchMemos(corpus, { expression: compileMemoSearch(q) }).map(m => m.id)
const matches = (q: string, memo: Memo) => compileMemoSearch(q)!.matches(memo)

describe('feed search', () => {
  it('combines words, OR, exclusions, parentheses and exact phrases', () => {
    assert.deepEqual(ids(' 预算   会议 '), ['1'])
    assert.deepEqual(ids('会议 OR 出差 预算'), ['1', '2', '3'])
    assert.deepEqual(ids('(会议|出差) 预算'), ['1', '3'])
    assert.deepEqual(ids('(会议 OR 出差) -草稿'), ['1', '2', '3'])
    assert.deepEqual(ids('-(会议 (预算 | 纪要))'), ['3', '4'])
    assert.deepEqual(ids('“项目 a” OR "项目 B"'), ['1', '4'])
    assert.deepEqual(ids('"会议 预算"'), [])
    assert.deepEqual(compileMemoSearch('草稿 -收款 -("预算" | #工作)')?.terms, ['草稿'])
  })

  it('checks real tag subtrees and local creation days alongside view filters', () => {
    assert.deepEqual(ids('#WoRk'), ['1', '3'])
    assert.deepEqual(ids('工作 -#工作'), [])
    assert.deepEqual(ids('after:2026-01-01 before:2026-01-04'), ['2', '3'])
    assert.deepEqual(searchMemos(corpus, { tag: 'work', expression: compileMemoSearch('出差') }).map(m => m.id), ['3'])
    assert.deepEqual(searchMemos(corpus, { day: '2026-01-04', expression: compileMemoSearch('会议') }).map(m => m.id), ['1'])
  })

  it('recognizes nested or checked tasks, tables and both kinds of images, skipping code', () => {
    assert.deepEqual(ids('has:todo'), ['1'])
    assert.deepEqual(ids('has:image'), ['2'])
    assert.deepEqual(ids('has:table'), ['3'])
    assert.deepEqual(ids('#work -has:todo'), ['3'])
    assert.ok(matches('has:image', { ...note('5', 'text'), images: ['2026-01-01/a.jpg'] }))
    const snippet = note('6', '~~~\n![test](a.jpg)\n- [ ] 空\n名称 | 价格\n--- | ---\n~~~\n`![img](img.jpg)`')
    assert.ok(!matches('has:todo | has:table | has:image', snippet))
    snippet.content = '- [ ] 空'
    assert.ok(matches('has:todo', snippet))
  })

  it('keeps malformed expressions, reserved text and literal callers searchable', () => {
    for (const q of ['"短语', '会议 OR', '(预算', '预算)', '()', '|', 'a||b', 'a-b', '-1', 'fn(x)', 'before:2026-02-29', 'has:music', '('.repeat(3000)]) {
      assert.ok(matches(q, note('5', q)), q)
    }
    assert.ok(matches('"has:todo"', note('5', 'has:todo')))
    assert.equal(compileMemoSearch('  '), undefined)
    assert.equal(searchMemos(corpus, {text: '会议 预算'}).length, 0)
    assert.equal(searchMemos(corpus, {text: 'has:todo'}).length, 0)
  })
})
