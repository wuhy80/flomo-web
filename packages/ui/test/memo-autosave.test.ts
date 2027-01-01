import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { FlomoVault, MemoryCacheArea } from '@flomo/core'
import { MemoryStore } from '@flomo/core/testing'
import { EditorDrafts } from '../src/editor-drafts.ts'
import { activeMemo, autoSaveMemo, closeActiveMemo, scheduleMemoSave } from '../src/memo-autosave.ts'

const slot = 'memo:note'
async function setup() {
  const { vault } = await FlomoVault.create(new MemoryStore(), 'pw', 1000)
  const area = new MemoryCacheArea()
  const drafts = new EditorDrafts(area, 'test@main')
  await drafts.load(vault, [])
  const commits: string[] = []
  const edits: string[] = []
  let current = '初始'
  const schedule = (value: string, original = '初始') => {
    drafts.backup(slot, { value, base: original, editorMode: 'markdown' })
    scheduleMemoSave(drafts, 'note', 'markdown', value, original, (id, content, mode, base) => {
      assert.equal(id, 'note')
      assert.equal(mode, 'markdown')
      if (current !== base) return false
      current = content
      edits.push(content)
      return true
    }, text => { commits.push(text) })
  }
  return { area, vault, drafts, commits, edits, schedule, update: (next: string) => { current = next } }
}

describe('existing memo autosave', () => {
  it('submits only the latest text, leaves pending edits recoverable and preserves native formatting', async () => {
    const { drafts, schedule, commits, edits } = await setup()
    schedule('未完成')
    schedule('  - [ ] ')
    drafts.flushEditors()
    assert.deepEqual(edits, ['  - [ ] '])
    assert.deepEqual(commits, edits)
    assert.equal(drafts.get(slot)?.submitted?.content, '  - [ ] ')
    drafts.saved()
    schedule('再写一行', '  - [ ] ')
    drafts.flushEditors()
    assert.deepEqual(commits, ['  - [ ] ', '再写一行'])
    await drafts.drain()
  })

  it('never submits empty text, a cancelled timer, disabled autosave or a draft whose base changed', async () => {
    const { drafts, schedule, commits, edits, update } = await setup()
    schedule('  \n')
    drafts.flushEditors()
    schedule('初始\n\n')
    drafts.flushEditors()
    schedule('未完成输入')
    drafts.cancel(slot)
    drafts.flushEditors()
    schedule('仅本地')
    await drafts.savePreference(autoSaveMemo, false)
    drafts.flushEditors()
    await drafts.savePreference(autoSaveMemo, true)
    schedule('草稿')
    update('别人更新了')
    drafts.flushEditors()
    assert.deepEqual(commits, [])
    assert.deepEqual(edits, [])
    assert.equal(drafts.get(slot)?.value, '草稿')
    assert.equal(drafts.get(slot)?.submitted, undefined)
    await drafts.drain()
  })

  it('a stale snapshot or changing editor mode cannot publish another revision', async () => {
    const { drafts } = await setup()
    await drafts.put(slot, { value: '草稿', base: '初始', editorMode: 'outline' })
    const fail = () => assert.fail('stale autosave')
    scheduleMemoSave(drafts, 'note', 'markdown', '草稿', '初始', fail, fail)
    scheduleMemoSave(drafts, 'note', 'outline', '其他内容', '初始', fail, fail)
    scheduleMemoSave(drafts, 'note', 'outline', '草稿', '已更新', fail, fail)
    drafts.flushEditors()
    assert.equal(drafts.get(slot)?.submitted, undefined)
  })

  it('restores only the active editor from encrypted storage and forgets explicitly closed cards', async () => {
    const { drafts, area, vault } = await setup()
    await drafts.savePreference(activeMemo, '敏感笔记编号')
    closeActiveMemo(drafts, 'other')
    assert.ok(area.keys().every(key => !area.getItem(key)?.includes('敏感笔记编号')))
    await drafts.load(vault, [])
    assert.equal(drafts.preference(activeMemo, null), '敏感笔记编号')
    closeActiveMemo(drafts, '敏感笔记编号')
    await drafts.load(vault, [])
    assert.equal(drafts.preference(activeMemo, null), null)
  })
})
