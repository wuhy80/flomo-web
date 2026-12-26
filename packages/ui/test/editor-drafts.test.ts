import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { FlomoVault, MemoryCacheArea } from '@flomo/core'
import { MemoryStore } from '@flomo/core/testing'
import { EditorDrafts, emptyDiary, memoModeSlot } from '../src/editor-drafts.ts'
import { diaryTemplate, withTemplate } from '../src/outline-settings.ts'

const entry = { value: '最新内容 #私密', base: '原来的文字' }

describe('encrypted editor drafts', () => {
  it('remembers Markdown and outline independently after reload, including the old diary default', async () => {
    const { vault } = await FlomoVault.create(new MemoryStore(), 'pw', 1000)
    const area = new MemoryCacheArea()
    const drafts = new EditorDrafts(area, 'user/notes')
    await drafts.load(vault, [])
    await drafts.savePreference('outline-mode', true)
    await drafts.rememberMode('diary:2026-12-25', false)
    await drafts.rememberMode('diary:2026-12-26', true)
    await drafts.rememberMode('memo:abc', true)
    await drafts.rememberMode('capture:previous', true)
    drafts.saved()
    drafts.discard('memo:abc')
    await drafts.load(vault, [])
    assert.equal(drafts.outlineMode('diary:2026-12-25'), false)
    assert.equal(drafts.outlineMode('diary:2026-12-26'), true)
    assert.equal(drafts.outlineMode('diary:2026-12-27'), true)
    assert.equal(drafts.outlineMode('memo:abc'), true)
    assert.equal(drafts.outlineMode('memo:xyz'), false)
    assert.equal(drafts.outlineMode('capture'), true)
    assert.equal(drafts.outlineMode('capture:next'), true)
    assert.deepEqual(drafts.diaryDays(), [])
    const other = new EditorDrafts(area, 'user/other')
    await other.load(vault, [])
    assert.equal(other.outlineMode('memo:abc'), false)
  })

  it('shares the mode of the primary diary with its card without affecting duplicate day tags', async () => {
    const { vault } = await FlomoVault.create(new MemoryStore(), 'pw', 1000)
    const diary = vault.add('#日记/2026/12/25\n主日记')
    const another = { ...vault.add('#日记/2026/12/25\n其他记录'), createdAt: '2027-01-01T00:00:00Z' }
    const entries = [another, { ...diary, createdAt: '2026-12-25T12:00:00Z' }]
    assert.equal(memoModeSlot(diary, entries), 'diary:2026-12-25')
    assert.equal(memoModeSlot(another, entries), 'memo:' + another.id)
  })

  it('persists templates and per-day folds encrypted, outside the submission queue', async () => {
    const { vault } = await FlomoVault.create(new MemoryStore(), 'pw', 1000)
    const area = new MemoryCacheArea()
    const drafts = new EditorDrafts(area, 'me/data')
    const slot = 'diary:2026-12-25'
    await drafts.load(vault, [])
    assert.equal(diaryTemplate(drafts).automatic, false)
    const template = { text: '- 内部项目\n  - [ ] 设计进度', automatic: true }
    assert.ok(await drafts.savePreference('diary-template', template))
    await drafts.savePreference('folds:' + slot, [[0, '内部项目']])
    drafts.saved()
    for (const key of area.keys()) assert.ok(!area.getItem(key)?.includes('内部项目'))
    await drafts.load(vault, [])
    assert.deepEqual(diaryTemplate(drafts), template)
    assert.equal(withTemplate('', slot, template.text), '#日记/2026/12/25\n' + template.text)
    assert.deepEqual(drafts.preference('folds:' + slot, []), [[0, '内部项目']])
    assert.deepEqual(drafts.preference('folds:diary:2026-12-26', []), [])
    drafts.clear()
    assert.equal(area.size, 0)
  })

  it('separates repositories, branches, slots and vault keys across reloads', async () => {
    const { vault } = await FlomoVault.create(new MemoryStore(), 'pw', 1000)
    const { vault: another } = await FlomoVault.create(new MemoryStore(), 'pw', 1000)
    const area = new MemoryCacheArea()
    const drafts = new EditorDrafts(area, 'me/data@main')
    await drafts.load(vault, [])
    assert.equal(await drafts.put('capture', entry), true)
    const key = area.keys()[0]!
    const data = area.getItem(key)!
    assert.ok(!data.includes(entry.value) && !data.includes(entry.base))
    assert.ok(!data.includes(vault.rawKeyBase64))
    area.setItem(key.replace('capture', 'memo:1'), data)
    const otherBranch = new EditorDrafts(area, 'me/data@other')
    await otherBranch.load(vault, [])
    assert.equal(otherBranch.get('capture'), undefined)
    await drafts.load(another, [])
    assert.equal(drafts.get('capture'), undefined)
    await drafts.load(vault, [])
    assert.deepEqual(drafts.get('capture'), entry)
    assert.equal(drafts.get('memo:1'), undefined)
    drafts.clear()
    assert.equal(area.size, 0)
  })

  it('never puts back a cancelled or superseded edit when encryption finishes late', async () => {
    const area = new MemoryCacheArea()
    const drafts = new EditorDrafts(area, 'me/data')
    let release!: (value: string) => void
    const slow = new Promise<string>((resolve) => { release = resolve })
    await drafts.load({
      sealDraft: async (_, data) => data.includes('旧版') ? slow : 'new-ciphertext',
      openDraft: async () => '',
    }, [])
    const first = drafts.put('capture', { ...entry, value: '旧版' })
    const other = drafts.put('memo:2', { ...entry, value: '旧版' })
    drafts.discard('memo:2')
    await drafts.put('capture', entry)
    release('old-ciphertext')
    await Promise.all([first, other])
    assert.deepEqual(area.keys().map((key) => area.getItem(key)), ['new-ciphertext'])
    assert.equal(drafts.get('capture'), entry)
  })

  it('recovers an interrupted submit but never restores a confirmed one', async () => {
    const { vault } = await FlomoVault.create(new MemoryStore(), 'pw', 1000)
    const area = new MemoryCacheArea()
    const drafts = new EditorDrafts(area, 'me/data')
    await drafts.load(vault, [])
    const memo = vault.add(entry.value)
    await drafts.put('capture', { ...entry, submitted: { id: memo.id, content: entry.value } })
    await drafts.load(vault, [])
    assert.deepEqual(drafts.get('capture'), entry)
    await drafts.load(vault, [memo])
    assert.equal(drafts.get('capture'), undefined)
    assert.equal(area.size, 0)
  })

  it('reports unavailable local storage and keeps the live text in memory', async () => {
    const drafts = new EditorDrafts(undefined, 'me/data')
    assert.equal(await drafts.put('capture', entry), false)
    assert.equal(drafts.get('capture'), entry)
    drafts.close()
    assert.equal(drafts.get('capture'), undefined)
  })

  it('keeps consecutive captures separate across a reload before the first upload', async () => {
    const { vault } = await FlomoVault.create(new MemoryStore(), 'pw', 1000)
    const drafts = new EditorDrafts(new MemoryCacheArea(), 'me/data')
    await drafts.load(vault, [])
    await drafts.put(drafts.captureSlot, { value: '第一条', base: '' })
    drafts.submitted(drafts.captureSlot, '1', '第一条')
    await drafts.put(drafts.captureSlot, { value: '第二条', base: '' })
    await drafts.load(vault, [])
    const first = drafts.get(drafts.captureSlot)!.value
    drafts.submitted(drafts.captureSlot, '2', first)
    const second = drafts.get(drafts.captureSlot)!.value
    assert.deepEqual(new Set([first, second]), new Set(['第一条', '第二条']))
    drafts.saved()
    assert.equal(drafts.get(drafts.captureSlot)?.value, second)
  })

  it('protects a cleared diary even when its date tag remains', () => {
    const slot = 'diary:2026-12-25'
    assert.ok(emptyDiary(slot, '  \n#日记/2026/12/25\n'))
    assert.ok(!emptyDiary(slot, '#日记/2026/12/25\n正文'))
  })

  it('recovers typing before the first day was synced and retires an already saved draft', async () => {
    const { vault } = await FlomoVault.create(new MemoryStore(), 'pw', 1000)
    const drafts = new EditorDrafts(new MemoryCacheArea(), 'me/data')
    const slot = 'diary:2026-12-25'
    const base = '#日记/2026/12/25'
    const value = base + '\n随手写下的第一行'
    await drafts.load(vault, [])
    await drafts.put(slot, { value, base })
    await drafts.load(vault, [])
    assert.deepEqual(drafts.get(slot), { value, base: '' })
    await drafts.load(vault, [vault.add(value)])
    assert.equal(drafts.get(slot), undefined)
  })
})
