import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { FlomoVault, MemoryCacheArea } from '@flomo/core'
import { MemoryStore } from '@flomo/core/testing'
import { BACKUP_PAUSE_MS, EditorDrafts, emptyDiary, memoModeSlot } from '../src/editor-drafts.ts'
import { diaryTemplate, withTemplate } from '../src/outline-settings.ts'

const entry = { value: '最新内容 #私密', base: '原来的文字' }

describe('saved drafts', () => {
  async function setup() {
    const { vault } = await FlomoVault.create(new MemoryStore(), 'pw', 1000)
    const area = new MemoryCacheArea()
    const drafts = new EditorDrafts(area, 'notes@main')
    await drafts.load(vault, [])
    const store = async (n: number) => {
      const slot = drafts.captureSlot
      await drafts.put(slot, { value: '私密草稿' + n, base: '', editorMode: 'markdown' })
      return drafts.saveCapture(slot)
    }
    return { area, vault, drafts, store }
  }

  it('protects uncommitted text in memory and on the lock screen, but ignores preferences', async () => {
    const { area, vault, drafts } = await setup()
    await drafts.savePreference('template', '偏好')
    await drafts.rememberVersion('test', '旧文章')
    assert.equal(drafts.hasLocalDrafts(), false)
    for (const slot of ['capture', 'memo:n', 'diary:day', 'merge:copy']) {
      drafts.backup(slot, entry)
      assert.equal(drafts.hasLocalDrafts(), true)
      drafts.flushBackups()
      await drafts.drain()
      drafts.close()
      assert.equal(drafts.hasLocalDrafts(), true)
      assert.equal(new EditorDrafts(area, 'other').hasLocalDrafts(), false)
      await drafts.load(vault, [])
      if (slot === 'merge:copy') assert.equal(drafts.mergeDrafts()[0]?.[1].value, entry.value)
      drafts.discard(slot)
      assert.equal(drafts.hasLocalDrafts(), false)
    }
  })

  it('protects an in-memory edit and a new draft from another tab during batch edits', async () => {
    const { drafts, vault, area } = await setup()
    const other = new EditorDrafts(area, 'notes@main')
    await other.load(vault, [])
    assert.equal(drafts.hasDraft('memo:a'), false)
    drafts.backup('memo:a', entry)
    assert.equal(drafts.hasDraft('memo:a'), true)
    drafts.discard('memo:a')
    await other.put('memo:a', entry)
    assert.equal(drafts.get('memo:a'), undefined)
    assert.equal(drafts.hasDraft('memo:a'), true)
    assert.equal(drafts.hasDraft('memo:b'), false)
    other.discard('memo:a')
    assert.equal(drafts.hasDraft('memo:a'), false)
    other.close()
  })

  it('only notifies note tabs when the draft status changes', async () => {
    const { drafts } = await setup()
    let count = 0
    const stop = drafts.subscribe(() => count++)
    drafts.backup('memo:x', entry)
    drafts.backup('memo:x', { ...entry, value: '又一个字' })
    assert.equal(count, 1)
    drafts.submitted('memo:x', 'x', '又一个字')
    assert.equal(count, 2)
    drafts.saved()
    assert.equal(count, 3)
    stop()
  })

  it('retains seven encrypted entries newest first across reloads, without touching automatic backups', async () => {
    const { area, vault, drafts, store } = await setup()
    await drafts.put('diary:2026-12-25', entry)
    await drafts.put('memo:test', entry)
    await drafts.savePreference('template', '保留模板')
    for (let i = 1; i <= 8; i++) assert.ok(await store(i))
    assert.equal(drafts.get(drafts.captureSlot), undefined)
    assert.equal(area.keys().filter(key => key.includes(':saved:')).length, 7)
    assert.ok(area.keys().every(key => !area.getItem(key)?.includes('私密草稿')))
    await drafts.load(vault, [])
    assert.deepEqual(drafts.savedDrafts().map(d => d.value), [8, 7, 6, 5, 4, 3, 2].map(i => '私密草稿' + i))
    assert.deepEqual(drafts.get('diary:2026-12-25'), entry)
    assert.deepEqual(drafts.get('memo:test'), entry)
    assert.equal(drafts.preference('template', ''), '保留模板')
    assert.equal(vault.all().length, 0)
  })

  it('keeps both the capture and all seven drafts when the browser refuses a write', async () => {
    const { area, vault, drafts, store } = await setup()
    for (let i = 1; i <= 7; i++) await store(i)
    const write = area.setItem.bind(area)
    area.setItem = (key, data) => { if (!key.includes(':saved:')) write(key, data) }
    assert.equal(await store(8), false)
    await drafts.load(vault, [])
    assert.equal(drafts.get(drafts.captureSlot)?.value, '私密草稿8')
    assert.equal(drafts.savedDrafts().length, 7)
    assert.equal(drafts.savedDrafts().at(-1)?.value, '私密草稿1')
  })

  it('resumes in the original mode, preserves occupied inputs and removes only the selected draft', async () => {
    const { drafts, vault, store } = await setup()
    await store(1)
    await drafts.put('capture', { value: '- 任务', base: '', editorMode: 'outline' })
    await drafts.saveCapture('capture')
    const [second, first] = drafts.savedDrafts()
    await drafts.put('capture', entry)
    assert.equal(await drafts.resumeDraft(second!.slot), false)
    assert.equal(drafts.get('capture'), entry)
    drafts.discard('capture')
    assert.ok(await drafts.resumeDraft(second!.slot))
    assert.equal(drafts.savedDrafts().length, 1)
    assert.ok(drafts.deleteDraft(first!.slot))
    await drafts.load(vault, [])
    assert.deepEqual(drafts.get('capture'), { value: '- 任务', base: '', editorMode: 'outline' })
    assert.equal(drafts.savedDrafts().length, 0)
  })

  it('converts once, retains an unacknowledged draft and removes it on successful sync', async () => {
    const { drafts, vault, area, store } = await setup()
    await store(1)
    const { slot } = drafts.savedDrafts()[0]!
    drafts.convertDraft(slot, () => undefined)
    assert.equal(drafts.savedDrafts().length, 1)
    const memo = drafts.convertDraft(slot, (text, mode) => vault.add(text, undefined, mode))
    assert.ok(memo)
    assert.equal(memo.editorMode, 'markdown')
    assert.equal(memo.content, '私密草稿1')
    assert.equal(drafts.savedDrafts()[0]?.submitted?.id, memo.id)
    drafts.convertDraft(slot, () => assert.fail('duplicate conversion'))
    assert.equal(drafts.deleteDraft(slot), false)
    const reopened = new EditorDrafts(area, 'notes@main')
    await reopened.load(vault, [])
    assert.equal(reopened.savedDrafts()[0]?.value, memo.content)
    drafts.saved()
    assert.equal(drafts.savedDrafts().length, 0)
    assert.equal(area.size, 0)
    assert.equal(vault.all().length, 1)
  })

  it('does not clear new typing or publish a stale draft from another tab', async () => {
    const { drafts, vault, area, store } = await setup()
    await store(1)
    const { slot } = drafts.savedDrafts()[0]!
    const tab = new EditorDrafts(area, 'notes@main')
    await tab.load(vault, [])
    assert.ok(tab.deleteDraft(slot))
    drafts.convertDraft(slot, () => assert.fail('the draft has been removed'))
    await drafts.put('capture', entry)
    const saving = drafts.saveCapture('capture')
    await drafts.put('capture', { ...entry, value: '刚输入的内容' })
    assert.equal(await saving, false)
    await drafts.load(vault, [])
    assert.equal(drafts.savedDrafts().length, 0)
    assert.equal(drafts.get('capture')?.value, '刚输入的内容')
  })
})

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

  it('backs a draft up once typing pauses, not on every keystroke', async () => {
    const { vault } = await FlomoVault.create(new MemoryStore(), 'pw', 1000)
    const area = new MemoryCacheArea()
    const drafts = new EditorDrafts(area, 'me/data')
    let seals = 0
    await drafts.load({
      sealDraft: async (slot, text) => { seals += 1; return vault.sealDraft(slot, text) },
      openDraft: (slot, data) => vault.openDraft(slot, data),
    }, [])

    const results: boolean[] = []
    for (const text of ['一', '一二', '一二三']) {
      drafts.backup('capture', { value: text, base: '' }, (ok) => results.push(ok))
    }
    assert.equal(drafts.get('capture')?.value, '一二三', 'the live entry never waits')
    assert.equal(seals, 0, 'nothing is sealed while the typing continues')

    await new Promise((resolve) => setTimeout(resolve, BACKUP_PAUSE_MS + 50))
    assert.equal(seals, 1, 'one seal for three keystrokes')
    assert.deepEqual(results, [true], 'and only the newest revision reports back')
    await drafts.load(vault, [])
    assert.equal(drafts.get('capture')?.value, '一二三')
  })

  it('writes a paused backup out at once when the page goes away or the session closes', async () => {
    const { vault } = await FlomoVault.create(new MemoryStore(), 'pw', 1000)
    const drafts = new EditorDrafts(new MemoryCacheArea(), 'me/data')
    let seals = 0
    const counted = {
      sealDraft: async (slot: string, text: string) => { seals += 1; return vault.sealDraft(slot, text) },
      openDraft: (slot: string, data: string) => vault.openDraft(slot, data),
    }
    await drafts.load(counted, [])

    drafts.backup('memo:1', { value: '切走标签页前的输入', base: '' })
    drafts.flushBackups()
    assert.equal(seals, 1, 'flushing does not wait for the pause')

    drafts.backup('memo:2', { value: '关窗前的输入', base: '' })
    drafts.close()
    await new Promise((resolve) => setTimeout(resolve, 30))

    await drafts.load(vault, [])
    assert.equal(drafts.get('memo:1')?.value, '切走标签页前的输入')
    assert.equal(drafts.get('memo:2')?.value, '关窗前的输入', 'closing the session wrote the paused backup out')
  })

  it('lets a submit supersede a paused backup, and a discard drop one', async () => {
    const { vault } = await FlomoVault.create(new MemoryStore(), 'pw', 1000)
    const area = new MemoryCacheArea()
    const drafts = new EditorDrafts(area, 'me/data')
    let seals = 0
    await drafts.load({
      sealDraft: async (slot, text) => { seals += 1; return vault.sealDraft(slot, text) },
      openDraft: (slot, data) => vault.openDraft(slot, data),
    }, [])

    drafts.backup('capture', { value: '刚输入', base: '' })
    await drafts.put('capture', { value: '刚输入', base: '', submitted: { id: 'm1', content: '刚输入' } })
    drafts.backup('memo:2', { value: '放弃的输入', base: '' })
    drafts.discard('memo:2')

    await new Promise((resolve) => setTimeout(resolve, BACKUP_PAUSE_MS + 50))
    assert.equal(seals, 1, 'the submit’s write alone; neither paused write ran')
    assert.equal(area.keys().length, 1, 'one key in storage')
    await drafts.load(vault, [])
    // A reload hands an unacknowledged submit back as a plain draft, as before.
    assert.deepEqual(drafts.get('capture'), { value: '刚输入', base: '' })
    assert.equal(drafts.get('memo:2'), undefined)
  })

  it('keeps the previous pending save when further writing is discarded', async () => {
    const { vault } = await FlomoVault.create(new MemoryStore(), 'pw', 1000)
    const drafts = new EditorDrafts(new MemoryCacheArea(), 'me/data')
    await drafts.load(vault, [])
    const slot = 'memo:m1'
    await drafts.put(slot, entry)
    drafts.submitted(slot, 'm1', entry.value)
    drafts.backup(slot, { value: '后来输入的内容', base: entry.value })
    drafts.abandon(slot)
    assert.equal(drafts.get(slot)?.submitted?.content, entry.value)
    drafts.saved()
    drafts.abandon(slot)
    assert.equal(drafts.get(slot), undefined)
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
