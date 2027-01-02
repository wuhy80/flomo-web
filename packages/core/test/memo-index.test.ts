import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { acceptIndex, backlinks, compileMemoSearch, indexBody, memoHeadings, needsIndex, outgoingLinks,
  resolveLinkTarget, searchMemos, type Memo } from '../src/index.ts'

const stamp = '2030-01-01T00:00:00.000Z'
function note(id: string, content: string): Memo {
  return { id, content, tags: [], createdAt: stamp, updatedAt: stamp }
}

describe('in-memory memo index', () => {
  it('normalizes links and text identically before and after worker warmup', () => {
    const target = note('one', '# Heading\n\n文中有 KEYWORD\n\n```\n代码部分\n```')
    const source = note('two', '**[[keyword#Heading]]** [[memo:one]] [[keyword#Heading]]\n\n```\n[[代码部分]]\n```')
    const memos = [target, source]
    const query = compileMemoSearch('"有 keyword" -不存在')
    function results() {
      return {
        matches: searchMemos(memos, { expression: query }),
        from: backlinks(target, memos),
        to: outgoingLinks(source, memos),
        code: resolveLinkTarget('代码部分', memos),
      }
    }
    const first = results()
    assert.deepEqual(first.matches, [target])
    assert.equal(first.from[0]?.source, source)
    assert.equal(first.to.length, 2)
    assert.deepEqual(first.code, [])
    for (const memo of memos) acceptIndex(memo, memo.content, indexBody(memo.content))
    assert.deepEqual(results(), first)
    assert.ok(memos.every(m => !needsIndex(m)))
  })

  it('shares heading completions with the worker without retaining obsolete titles', () => {
    const memo = note('page', '## **标题** A\n\n~~~\n# code\n~~~\n\n## B')
    const reply = indexBody(memo.content)
    assert.deepEqual(reply.headings, ['标题 A', 'B'])
    assert.deepEqual(memoHeadings(memo), reply.headings)
    acceptIndex(memo, memo.content, reply)
    assert.equal(memoHeadings(memo), reply.headings)
    const old = memo.content
    memo.content = '## C'
    acceptIndex(memo, old, reply)
    assert.deepEqual(memoHeadings(memo), ['C'])
    assert.equal(memoHeadings(memo), memoHeadings(memo))
  })

  it('ignores a late reply and never uses indices for a different body', () => {
    const memo = note('one', 'Original [[Old]]')
    const original = memo.content
    const reply = indexBody(original)
    acceptIndex(memo, original, reply)
    memo.content = '修改后 [[New]]'
    acceptIndex(memo, original, reply)
    assert.equal(needsIndex(memo), true)
    assert.equal(searchMemos([memo], { text: 'original' }).length, 0)
    assert.equal(outgoingLinks(memo, [memo])[0]?.target, 'New')
    assert.equal(resolveLinkTarget('修改后', [memo]).length, 1)
    assert.equal(needsIndex(memo), false)
    assert.equal(needsIndex({ ...memo }), true)
  })
})
