import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  addChild, addressOf, branchMarkdown, deleteBranches, findAddress, moveBranches, nodeRef, outlineIndex,
  parseMemoRefs, readNodeRef, readOutline, selectedBranches,
} from '../src/index.ts'

describe('outline branch operations', () => {
  const rows = readOutline('- 甲\n- 乙\n  - 子项\n- 丙\n- 丁').rows
  const picked = new Set([2, 3, 4])
  it('deduplicates parent/child ranges and keeps siblings ordered on either side of a target', () => {
    const batch = selectedBranches(rows, picked)
    assert.deepEqual(batch.roots, [1, 3])
    assert.equal(branchMarkdown(batch.all), '- 乙\n  - 子项\n- 丙')
    assert.equal(branchMarkdown(moveBranches(rows, picked, 4, 'after')!), '- 甲\n- 丁\n- 乙\n  - 子项\n- 丙')
    assert.equal(branchMarkdown(moveBranches(rows, picked, 0, 'before')!), '- 乙\n  - 子项\n- 丙\n- 甲\n- 丁')
    assert.equal(branchMarkdown(deleteBranches(rows, batch.roots)), '- 甲\n- 丁')
    assert.equal(rows.length, 5)
  })
  it('nests and promotes whole selections and rejects invalid moves atomically', () => {
    const nested = moveBranches(rows, picked, 0, 'inside')!
    assert.equal(branchMarkdown(nested), '- 甲\n  - 乙\n    - 子项\n  - 丙\n- 丁')
    assert.equal(branchMarkdown(moveBranches(nested, picked, 0, 'after')!), branchMarkdown(rows))
    assert.equal(moveBranches(rows, picked, 2, 'inside'), null)
    assert.equal(moveBranches(rows, new Set([3, 4]), 0, 'inside'), null)
  })
  it('creates a child before any nested headings without disturbing existing nodes', () => {
    const headings = readOutline('# H\n- A\n## B\n- C').rows
    const next = addChild(headings, 0, 10)!
    assert.deepEqual(outlineIndex(next).map((n) => n.parent), [-1, 0, 0, 0, 3])
    assert.equal(branchMarkdown(addChild(readOutline('正文').rows, 0, 2)!), '- 正文\n  - ')
    assert.equal(addChild(readOutline('> 引用').rows, 0, 2), null)
  })
  it('uses the memo reference tokenizer and resolves reordered rows without exposing the label', () => {
    const loc = addressOf('2026-12-25', rows, 1)
    const ref = nodeRef(loc)
    assert.ok(!ref.includes('乙'))
    assert.deepEqual(readNodeRef(parseMemoRefs(ref)[0]!), loc)
    assert.equal(findAddress([rows[4]!, ...rows], loc), 2)
    assert.equal(findAddress(rows.slice(2), loc), -1)
    assert.equal(readNodeRef('diary:2026-02-30:0:aa'), null)
    assert.equal(readNodeRef('abc123'), null)
    const line = '- [ ] 回顾 ' + ref
    const carried = readOutline(line).rows
    assert.equal(carried[0]?.text, '回顾')
    assert.equal(branchMarkdown(carried), line)
    assert.equal(readOutline('- [ ] `' + ref + '`').rows[0]?.tail, '')
  })
})
