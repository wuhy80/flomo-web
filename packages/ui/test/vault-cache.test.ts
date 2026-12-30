import { it } from 'node:test'
import assert from 'node:assert/strict'
import { MemoryCacheArea } from '@flomo/core'
import { VaultCache } from '../src/vault-cache.ts'

const prefix = 'flomo-sim:cache:v1:me/data@default:'
const header = { text: 'header', sha: 'a' }
const file = { text: 'ciphertext', sha: 'b' }
const files = { months: { '2026-01': file }, todo: null, tags: null }

it('migrates a complete legacy set only after a durable save and isolates unrelated keys', async () => {
  const area = new MemoryCacheArea()
  const cache = new VaultCache(area, 'me/data')
  area.setItem(prefix + 'file:vault.json', JSON.stringify(header))
  area.setItem(prefix + 'dir:data', JSON.stringify([{ name: '2026-01.json' }]))
  const other = ['flomo-sim:trust:v1', 'flomo-sim:draft:v1:me', 'flomo-sim:cache:v1:me/data@work:file:vault.json']
  for (const name of other) area.setItem(name, 'keep')
  assert.equal((await cache.read())?.files, undefined)
  area.setItem(prefix + 'file:data/2026-01.json', JSON.stringify(file))
  assert.deepEqual((await cache.read())?.files, files)
  const save = area.setItem.bind(area)
  area.setItem = () => { throw new Error('quota') }
  await cache.save({ header, files, syncedAt: 1 })
  assert.ok(area.getItem(prefix + 'file:vault.json'))
  area.setItem = save
  await cache.save({ header, files, syncedAt: 2 })
  assert.deepEqual(await cache.read(), { header, files, syncedAt: 2 })
  assert.equal(area.getItem(prefix + 'file:vault.json'), null)
  await cache.clear()
  assert.deepEqual(area.keys(), other)
  assert.equal(await cache.read(), null)
})

it('updates just the acknowledged file, retaining another tab’s months and ignoring a stale vault key', async () => {
  const area = new MemoryCacheArea()
  const first = new VaultCache(area, 'me/data')
  const second = new VaultCache(area, 'me/data')
  await first.save({ header, files, syncedAt: 1 })
  await second.written(header, 'data/2026-02.json', { text: 'other', sha: 'c' })
  await first.written(header, 'todo.json', file)
  await first.written({ text: 'old', sha: 'old' }, 'data/2026-02.json', file)
  const last = await second.read()
  assert.equal(last?.files?.months['2026-02']?.text, 'other')
  assert.deepEqual(last?.files?.todo, file)
  assert.deepEqual(last?.files?.months['2026-01'], file)
})

it('unavailable storage never blocks an online read or a write', async () => {
  const fail = () => { throw new Error('unavailable') }
  const cache = new VaultCache({ setItem: fail, getItem: fail, removeItem: fail, keys: fail }, 'me/data')
  await cache.save({ header, files, syncedAt: 1 })
  assert.equal(await cache.read(), null)
  await cache.putImage('demo', new Uint8Array([1, 2]))
  assert.equal(await cache.image('demo'), null)
  await cache.clear()
})
