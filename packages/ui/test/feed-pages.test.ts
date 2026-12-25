import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import type { Memo } from '@flomo/core'
import { orderFeed, pageBounds, pageDates, readPage } from '../src/feed-pages.ts'

function memo(day: number, pinned = false): Memo {
  const stamp = new Date(2026, 0, day, 12).toISOString()
  return { id: String(day), content: '记录', createdAt: stamp, updatedAt: stamp, tags: [], pinned }
}

describe('feed pagination', () => {
  it('splits a year into pages without skipping or repeating pins', () => {
    const all = Array.from({ length: 365 }, (_, i) => memo(365 - i, i === 42 || i === 364))
    const ordered = orderFeed(all)
    const seen: string[] = []
    for (let i = 1; i <= 19; i++) {
      const { start, end, count } = pageBounds(all.length, i, 20)
      assert.equal(count, 19)
      seen.push(...ordered.slice(start, end).map((item) => item.id))
    }
    assert.deepEqual(seen.slice(0, 3), ['323', '1', '365'])
    assert.equal(seen.length, 365)
    assert.equal(new Set(seen).size, 365)
    assert.equal(all[0]?.id, '365')
  })

  it('clamps deleted last pages, stale bookmarks and empty results', () => {
    assert.deepEqual(pageBounds(365, 999, 20), { page: 19, count: 19, start: 360, end: 365 })
    assert.deepEqual(pageBounds(40, 3, 20), { page: 2, count: 2, start: 20, end: 40 })
    assert.deepEqual(pageBounds(0, 2, 10), { page: 1, count: 1, start: 0, end: 0 })
    for (const raw of [null, '', '0', '-2', '1.2', 'NaN', '9007199254740992']) assert.equal(readPage(raw), 1)
    assert.equal(readPage('16'), 16)
  })

  it('labels each page by local dates without counting older pins in the range', () => {
    const ordered = [memo(1, true), memo(5), memo(4), memo(3), memo(2)]
    assert.deepEqual(pageDates(ordered, 2), ['2026-01-05', '2026-01-03 至 2026-01-04', '2026-01-02'])
    assert.deepEqual(pageDates(ordered.slice(0, 1), 1), ['置顶笔记'])
  })
})
