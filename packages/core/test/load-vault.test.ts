import assert from 'node:assert/strict'
import { it } from 'node:test'

import { FlomoVault, readVaultFiles } from '../src/index.ts'
import { MemoryStore } from '../src/testing.ts'

async function setup() {
  const store = new MemoryStore()
  const { vault } = await FlomoVault.create(store, 'demo', 1000)
  vault.merge(Array.from({ length: 12 }, (_, i) => {
    const date = new Date(Date.UTC(2025, i, 15)).toISOString()
    return { id: String(i), createdAt: date, updatedAt: date, content: '笔记' + i, tags: [] }
  }))
  vault.addTodo('待办')
  vault.addTag('标签')
  await vault.flush()
  return { vault, store }
}

it('keeps the sorted feed isolated and invalidates it on edits, pinning, trash and remote merges', async () => {
  const { vault, store } = await setup()
  const reader = await FlomoVault.open(store, 'demo')
  await reader.loadAll()
  const list = reader.all()
  list.reverse()
  reader.addTodo('独立清单')
  assert.equal(reader.all()[0]?.id, '11')
  reader.pin('0', true)
  assert.equal(reader.all()[0]?.id, '0')
  reader.trash('0')
  assert.equal(reader.all().length, 11)
  reader.restore('0')
  assert.equal(reader.all()[0]?.id, '0')
  reader.edit('0', '本机')
  assert.equal(reader.all()[0]?.content, '本机')
  vault.edit('0', '云端')
  await vault.flush()
  await reader.flush()
  assert.ok(reader.all().some(memo => memo.content === '云端'))
  assert.ok(reader.all().some(memo => memo.content === '本机'))
})

it('loads at most four months at once, in deterministic order, and reads only changed months', async () => {
  const { vault, store } = await setup()
  const read = store.readText.bind(store)
  let active = 0
  let peak = 0
  const paths: string[] = []
  store.readText = async path => {
    paths.push(path)
    peak = Math.max(peak, ++active)
    await new Promise(resolve => setTimeout(resolve, 4))
    active--
    return read(path)
  }
  const files = await readVaultFiles(store)
  assert.equal(peak, 4)
  assert.equal(paths.length, 14)
  assert.equal(Object.keys(files.months)[0], '2025-12')
  paths.length = 0
  await readVaultFiles(store, files)
  assert.deepEqual(paths, ['todo.json', 'tags.json'])

  vault.edit('4', '五月更新')
  await vault.flush()
  store.remove('data/2025-07.json')
  store.remove('tags.json')
  paths.length = 0
  const latest = await readVaultFiles(store, files)
  assert.deepEqual(paths, ['todo.json', 'tags.json', 'data/2025-05.json'])
  assert.equal(await vault.loadFiles(latest), 11)
  assert.equal(vault.all().find(m => m.id === '4')?.content, '五月更新')
  assert.deepEqual(vault.addedTags(), [])
  assert.equal(vault.todos()[0]?.content, '待办')
  assert.equal(latest.months['2025-07'], undefined)
})

it('never treats an empty SHA as a hit or publishes a partial or unauthenticated load', async () => {
  const { vault, store } = await setup()
  const files = await readVaultFiles(store)
  const file = files.months['2025-01']!
  file.sha = ''
  file.text = 'corrupt'
  const list = store.listDir.bind(store)
  store.listDir = async path => (await list(path)).map(e => ({ ...e, sha: '' }))
  const repaired = await readVaultFiles(store, files)
  assert.notEqual(repaired.months['2025-01']?.text, file.text)
  vault.edit('2', '保留尚未保存的内容')
  await assert.rejects(vault.loadFiles(files))
  await assert.rejects(vault.loadFiles({ ...repaired, tags: { text: 'bad', sha: 'bad' } }))
  store.readText = async () => null
  await assert.rejects(vault.loadAll(), /分片/)
  assert.equal(vault.all().length, 12)
  assert.equal(vault.all().find(m => m.id === '2')?.content, '保留尚未保存的内容')
  assert.equal(vault.hasPendingWrites, true)
  assert.equal(vault.todos()[0]?.content, '待办')
  assert.deepEqual(vault.addedTags(), ['标签'])
})

it('keeps previously verified months, newer local edits and task undo during a partial refresh', async () => {
  const { vault, store } = await setup()
  const writer = await FlomoVault.open(store, 'demo')
  await writer.loadAll()
  const untouched = vault.all().find(m => m.id === '3')
  writer.edit('1', '远端改动')
  await writer.flush()
  const files = await readVaultFiles(store)
  let editing = false
  await vault.loadFiles(files, () => {
    if (editing) return
    editing = true
    vault.edit('2', '本地改动')
    vault.addTag('本机分类')
    vault.changeTodos(() => vault.addTodo('本机任务'))
  }, true)
  const notes = vault.all()
  assert.equal(notes.find(m => m.id === '3'), untouched)
  assert.equal(notes.find(m => m.id === '2')?.content, '本地改动')
  assert.equal(notes.find(m => m.id === '1')?.content, '远端改动')
  assert.ok(vault.canUndoTodos)
  assert.equal(vault.todos()[0]?.content, '本机任务')
  assert.equal(vault.conflictCopies, 0)
  await vault.flush()
  await writer.loadAll()
  assert.equal(writer.all().find(m => m.id === '2')?.content, '本地改动')
  assert.equal(writer.todos()[0]?.content, '本机任务')
  assert.deepEqual(writer.addedTags(), ['标签', '本机分类'])
})
