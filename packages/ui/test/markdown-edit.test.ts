import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { addressOf, FlomoVault, MemoryCacheArea, memosToJson, parseMemosJson, readOutline } from '@flomo/core'
import { MemoryStore } from '@flomo/core/testing'
import { EditorDrafts, memoEditorMode } from '../src/editor-drafts.ts'
import { markdownBlock, markdownIndex, markdownTask } from '../src/markdown-edit.ts'

describe('fixed note types', () => {
  it('keeps the chosen type in the encrypted memo, across edits, reload and JSON import', async () => {
    const store = new MemoryStore()
    const { vault } = await FlomoVault.create(store, 'pw', 1000)
    const a = vault.add('- 相同正文', undefined, 'outline')
    const b = vault.add('- 相同正文', undefined, 'markdown')
    vault.edit(a.id, '没有列表', 'markdown')
    vault.edit(b.id, '- 还是列表', 'outline')
    await vault.flush()
    const fresh = await FlomoVault.open(store, 'pw')
    await fresh.loadAll()
    for (const list of [fresh.all(), parseMemosJson(memosToJson(fresh.all())).memos]) {
      assert.equal(list.find((m) => m.id === a.id)?.editorMode, 'outline')
      assert.equal(list.find((m) => m.id === b.id)?.editorMode, 'markdown')
    }
    assert.equal(parseMemosJson('[{"content":"普通记录","editorMode":"html"}]').memos[0]?.editorMode, undefined)
  })

  it('uses a legacy diary preference until the first edit, then the saved type wins', async () => {
    const { vault } = await FlomoVault.create(new MemoryStore(), 'pw', 1000)
    const drafts = new EditorDrafts(new MemoryCacheArea(), 'repo')
    const old = vault.add('#日记/2026/12/25\n- 假期')
    await drafts.load(vault, [old])
    assert.equal(memoEditorMode(old, [old]), 'markdown')
    await drafts.rememberMode('diary:2026-12-25', true)
    assert.equal(memoEditorMode(old, [old], drafts), 'outline')
    const saved = vault.edit(old.id, old.content + '记录', 'outline')
    await drafts.rememberMode('diary:2026-12-25', false)
    assert.equal(memoEditorMode(saved, [saved], drafts), 'outline')
  })

  it('recovers the type of an unfinished capture independently of the next blank box', async () => {
    const { vault } = await FlomoVault.create(new MemoryStore(), 'pw', 1000)
    const drafts = new EditorDrafts(new MemoryCacheArea(), 'repo')
    await drafts.load(vault, [])
    await drafts.put('capture', { value: '- 未完成', base: '', editorMode: 'outline' })
    await drafts.rememberMode('capture', false)
    await drafts.load(vault, [])
    assert.equal(drafts.get('capture')?.editorMode, 'outline')
  })
})

describe('Markdown writing tools', () => {
  it('finds headings and diary references through hard breaks, code, and a leading date', () => {
    const tag = '#日记/2026/12/25'
    const text = tag + '\n\n# **进展**\n- 今天  \n  一起走\n```\n# 示例\n```\n## 下一步\n- [ ] 取书'
    const { rows } = readOutline(text, tag)
    const target = addressOf('2026-12-25', rows, rows.length - 1)
    const index = markdownIndex(text, target)
    assert.deepEqual(index.headings, [
      { start: text.indexOf('# **'), title: '进展', level: 1 },
      { start: text.indexOf('## 下一步'), title: '下一步', level: 2 },
    ])
    assert.equal(index.location, text.indexOf('- [ ]'))
  })

  it('changes only the heading or quote prefix, preserving the caret, diary tag and code', () => {
    assert.deepEqual(markdownBlock('前言\n## 题目', 7, 1), { value: '前言\n# 题目', caret: 6 })
    assert.deepEqual(markdownBlock('## 题目', 2, 2), { value: '题目', caret: 0 })
    assert.deepEqual(markdownBlock('#日记', 1, 0), { value: '> #日记', caret: 3 })
    assert.equal(markdownBlock('```js\nx\n```', 7, 2), null)
    assert.equal(markdownBlock('标题', 1, 7), null)
  })

  it('checks the exact preview line without replacing any neighboring tasks', () => {
    const text = '- [x] 甲\n  - [ ] 乙\n\n正文'
    assert.equal(markdownTask(text, 1), '- [x] 甲\n  - [x] 乙\n\n正文')
    assert.equal(markdownTask(text, 3), null)
    assert.equal(markdownTask(text, 100), null)
  })
})
