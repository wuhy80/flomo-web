import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import type { Memo } from '@flomo/core'
import { readTabs, closeTab, visitTab, noteTitle, quickMatches, recentLimit } from '../src/note-tabs.ts'

const stamp = '2026-12-29T12:00:00Z'
const memo = (id: string, content: string): Memo => ({ id, content, createdAt: stamp, updatedAt: stamp, tags: [] })

describe('note tabs', () => {
  it('restores accessible IDs, preserving order and dropping stale editor states', () => {
    assert.deepEqual(readTabs({ tabs: ['a', 'a', 'gone', 'b'], editing: ['a', 'c'], recent: ['gone', 'c', 'a'], side: 'gone' },
      new Set(['a', 'b', 'c'])), { tabs: ['a', 'b'], editing: ['a'], recent: ['c', 'a'], side: undefined })
    assert.deepEqual(readTabs(null, new Set()).tabs, [])
  })

  it('switches the reference with the main tab and preserves recent history on close', () => {
    const old = { tabs: ['a', 'b'], recent: ['b', 'a'], side: 'b', editing: ['a'] }
    const current = visitTab(old, 'b', 'a')
    assert.equal(current.side, 'a')
    assert.equal(visitTab(current, 'b'), current)
    assert.deepEqual(closeTab(current, 'a'), { side: undefined, tabs: ['b'], recent: ['b', 'a'], editing: [] })
    assert.deepEqual(old.editing, ['a'])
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
})
