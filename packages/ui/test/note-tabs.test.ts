import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import type { Memo } from '@flomo/core'
import { readTabs, closeTab, visitTab, noteTitle, quickMatches, recentLimit,
  moveTab, togglePin, reopenTab, splitWidth, defaultWidth, followNote, stepNote, navigationLimit, type NotePath } from '../src/note-tabs.ts'

const stamp = '2026-12-29T12:00:00Z'
const memo = (id: string, content: string): Memo => ({ id, content, createdAt: stamp, updatedAt: stamp, tags: [] })

describe('note tabs', () => {
  it('restores accessible IDs, preserving order and dropping stale editor states', () => {
    assert.deepEqual(readTabs({ tabs: ['a', 'a', 'gone', 'b'], editing: ['a', 'c'], recent: ['gone', 'c', 'a'], side: 'gone' },
      new Set(['a', 'b', 'c'])), { tabs: ['a', 'b'], editing: ['a'], recent: ['c', 'a'], side: undefined,
      pinned: [], closed: [], width: defaultWidth })
    assert.deepEqual(readTabs(null, new Set()).tabs, [])
  })

  it('switches the reference with the main tab and preserves recent history on close', () => {
    const old = { tabs: ['a', 'b'], recent: ['b', 'a'], side: 'b', editing: ['a'] }
    const current = visitTab(old, 'b', 'a')
    assert.equal(current.side, 'a')
    assert.equal(visitTab(current, 'b'), current)
    assert.deepEqual(closeTab(current, 'a'), { side: undefined, tabs: ['b'], recent: ['b', 'a'], editing: [],
      closed: [{ id: 'a', index: 0, editing: true }] })
    assert.deepEqual(old.editing, ['a'])
  })

  it('restores only known pins and closed tabs and bounds split preferences', () => {
    const { tabs, pinned, closed, width } = readTabs({
      tabs: ['a', 'b'], pinned: ['b', 'c', 'gone'], width: 99,
      closed: ['b', 'c', 'c', 'gone'].map(id => ({ id, index: -1, editing: false })),
    }, new Set(['a', 'b', 'c']))
    assert.deepEqual(tabs, ['b', 'a'])
    assert.deepEqual(pinned, ['b'])
    assert.deepEqual(closed, [{ id: 'c', index: 2, editing: false }])
    assert.equal(width, 68)
    assert.equal(splitWidth(-2), 32)
    assert.equal(splitWidth(NaN), defaultWidth)
  })

  it('moves within pin groups, protects pinned tabs and restores batch closures in order', () => {
    const old = { tabs: ['a', 'b', 'c', 'd'], editing: ['b'], recent: ['c'], side: 'd' }
    const pinned = togglePin(old, 'c')
    assert.deepEqual(pinned.tabs, ['c', 'a', 'b', 'd'])
    assert.equal(closeTab(pinned, 'c'), pinned)
    assert.equal(moveTab(pinned, 'a', 0), pinned)
    const moved = moveTab(pinned, 'd', 1)
    assert.deepEqual(moved.tabs, ['c', 'd', 'a', 'b'])
    const closed = closeTab(moved, 'a', 'others')
    assert.deepEqual(closed.tabs, ['c', 'a'])
    assert.equal(closed.side, undefined)
    assert.deepEqual(closed.editing, [])
    const opened = reopenTab(reopenTab(closed))
    assert.deepEqual(opened.tabs, moved.tabs)
    assert.deepEqual(opened.editing, old.editing)
    assert.deepEqual(visitTab(closed, 'b').closed?.map(tab => tab.id), ['d'])
    assert.deepEqual(closeTab(moved, 'd', 'right').tabs, ['c', 'd'])
    assert.deepEqual(togglePin(pinned, 'c').pinned, [])
    assert.deepEqual(old.tabs, ['a', 'b', 'c', 'd'])
  })

  it('caps recent visits and keeps a stable tab order', () => {
    let current = readTabs(null, new Set())
    for (let i = 0; i < 50; i++) current = visitTab(current, String(i))
    current = visitTab(current, '0')
    assert.equal(current.tabs.length, 50)
    assert.equal(current.recent.length, recentLimit)
    assert.deepEqual(current.recent.slice(0, 3), ['0', '49', '48'])
  })
})

describe('primary note navigation', () => {
  const open = new Set(['a', 'b', 'c', 'd'])
  const visit = (ids: string[]) => ids.reduce<NotePath>((path, id) => followNote(path, id, open), { ids: [], at: -1 })

  it('preserves repeated visits, skips rerenders and clears forward history on a new branch', () => {
    const path = visit(['a', 'a', 'b', 'a', 'c'])
    assert.deepEqual(path, { ids: ['a', 'b', 'a', 'c'], at: 3 })
    assert.equal(stepNote(path, 1), path)
    const before = stepNote(path, -1)
    assert.equal(followNote(before, 'a', open), before)
    assert.equal(followNote(before, null, open), before)
    assert.deepEqual(stepNote(before, 1), path)
    assert.deepEqual(followNote(before, 'd', open), { ids: ['a', 'b', 'a', 'd'], at: 3 })
  })

  it('skips closed and deleted tabs and collapses newly adjacent duplicates', () => {
    const path = visit(['a', 'b', 'a', 'c', 'd'])
    const before = stepNote(path, -1)
    assert.deepEqual(followNote(before, 'c', new Set(['a', 'c', 'd'])), { ids: ['a', 'c', 'd'], at: 1 })
    assert.deepEqual(followNote(before, 'd', new Set(['a', 'd'])), { ids: ['a', 'd'], at: 1 })
    assert.deepEqual(followNote(before, 'a', new Set(['a', 'd'])), { ids: ['a', 'd'], at: 0 })
    assert.deepEqual(followNote(before, null, new Set()), { ids: [], at: -1 })
  })

  it('bounds the path without swallowing the oldest remaining note', () => {
    let path = visit(Array.from({ length: 200 }, (_, i) => i % 2 ? 'a' : 'b'))
    assert.equal(path.ids.length, navigationLimit)
    for (let i = 1; i < navigationLimit; i++) path = stepNote(path, -1)
    assert.equal(path.at, 0)
    assert.equal(stepNote(path, -1), path)
  })

  it('keeps Back and Forward reachable if the current note disappears remotely', () => {
    const path = stepNote(visit(['a', 'b', 'c']), -1)
    const remaining = new Set(['a', 'c'])
    const deleted = followNote(path, 'b', remaining)
    assert.equal(deleted.ids[stepNote(deleted, -1).at], 'a')
    assert.equal(deleted.ids[stepNote(deleted, 1).at], 'c')
    assert.deepEqual(followNote(stepNote(deleted, -1), 'a', remaining), { ids: ['a', 'c'], at: 0 })
  })
})

describe('quick switching', () => {
  const notes = [memo('a', '# 计划\n正文含有 Book'), memo('b', '- [x] **Book**'), memo('c', 'Book 项目'), memo('d', '看书 BOOK')]
  it('recognises titles, ranks exact and prefix matches first, and searches multiple terms', () => {
    assert.equal(noteTitle(notes[1]!), 'Book')
    assert.deepEqual(quickMatches(notes, ['a'], 'book').map(item => item.memo.id), ['b', 'c', 'd', 'a'])
    assert.deepEqual(quickMatches(notes, [], 'BOOK 计划').map(item => item.memo.id), ['a'])
  })
  it('shows recent visits first and skips the main tab when choosing a reference', () => {
    assert.deepEqual(quickMatches(notes, ['c', 'd'], '', 'c').map(item => item.memo.id), ['d', 'a', 'b'])
  })
  it('matches ordered title abbreviations below body matches, never scattered body characters', () => {
    const data = [memo('a', '写作 Project 计划'), memo('b', '工作\n写 P 计'), memo('c', '周记\n写P计')]
    assert.deepEqual(quickMatches(data, ['a'], '写p计').map(item => item.memo.id), ['c', 'a'])
    assert.deepEqual(quickMatches(data, [], '计P写'), [])
  })
  it('keeps late high-priority hits, even after a full page of matches', () => {
    const data = Array.from({ length: 300 }, (_, i) => memo(String(i), '周记\nBook'))
    data.push(memo('exact', 'Book'))
    const matches = quickMatches(data, ['299', '298'], 'book')
    assert.deepEqual(matches.slice(0, 4).map(item => item.memo.id), ['exact', '299', '298', '0'])
    assert.equal(matches.length, 40)
    assert.equal(quickMatches(data, [], '').length, recentLimit)
  })
})
