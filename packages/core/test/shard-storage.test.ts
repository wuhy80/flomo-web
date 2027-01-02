import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { FlomoVault, monthOf, readVaultFiles, type TextStore } from '../src/index.ts'
import { RECOMMENDED_MAX_BYTES } from '../src/github.ts'
import { MemoryStore } from '../src/testing.ts'

const PASSWORD = 'test password'
const FAST = 1_000
const long = '长文测试'.repeat(25_000)
const month = monthOf(new Date())
const path = `data/${month}.json`

type WriteOptions = Parameters<TextStore['writeText']>[2]

class LimitedStore extends MemoryStore {
  readonly writes: string[] = []
  cache?: { text: string; sha: string }

  override async writeText(name: string, text: string, options: WriteOptions) {
    assert.ok(Buffer.byteLength(text) <= RECOMMENDED_MAX_BYTES, name + ' exceeds the Contents limit')
    assert.ok(!text.includes('长文测试'))
    this.writes.push(name)
    const sha = await super.writeText(name, text, options)
    if (name === path) this.cache = { text: options.cacheText ?? text, sha }
    return sha
  }

  parts() { return this.paths().filter(name => name.startsWith('data/parts/')) }
}

async function load(store: MemoryStore) {
  const other = await FlomoVault.open(store, PASSWORD)
  await other.loadAll()
  return other
}

async function largeMonth() {
  const store = new LimitedStore()
  const { vault } = await FlomoVault.create(store, PASSWORD, FAST)
  const memo = vault.add(long.repeat(3))
  await vault.flush()
  return { store, vault, memo }
}

describe('oversized encrypted months', () => {
  it('keeps small months in v1, publishes the v2 root last and reuses the expanded cache by root SHA', async () => {
    const store = new LimitedStore()
    const { vault } = await FlomoVault.create(store, PASSWORD, FAST)
    vault.add(long)
    vault.add(long)
    await vault.flush()
    assert.equal(JSON.parse(store.raw(path)!).v, 1)
    assert.equal(store.parts().length, 0)

    const extra = vault.add(long + '末尾')
    await vault.flush()
    assert.equal(JSON.parse(store.raw(path)!).v, 2)
    assert.equal(store.parts().length, 1)
    assert.deepEqual(store.writes.slice(-2), [...store.parts(), path])
    const files = await readVaultFiles(store)
    assert.deepEqual(files.months[month], store.cache)
    assert.equal(vault.matchesSnapshot(files), true)
    assert.deepEqual([...await vault.remoteIndex()].map(([key]) => key), [month])

    const offline = await FlomoVault.open(store, PASSWORD)
    const read = store.readText.bind(store)
    let count = 0
    store.readText = async name => {
      if (name.startsWith('data/')) count++
      return read(name)
    }
    assert.equal(await offline.loadFiles(await readVaultFiles(store, files)), 3)
    assert.equal(count, 0)
    assert.equal(offline.all().find(m => m.id === extra.id)?.content === extra.content, true)
    offline.edit(extra.id, '精简')
    await offline.flush()
    assert.equal(JSON.parse(store.raw(path)!).v, 1)
    assert.equal(store.parts().length, 0)
    assert.equal((await load(store)).all().length, 3)
  })

  it('leaves the previous revision readable when staging fails midway through one oversized note', async () => {
    const { store, vault, memo } = await largeMonth()
    const first = store.raw(path)
    const oldParts = store.parts()
    const write = store.writeText.bind(store)
    store.writeText = async (name, text, options) => {
      if (name.endsWith('/2.part')) throw new TypeError('fetch failed')
      return write(name, text, options)
    }
    vault.edit(memo.id, long.repeat(6))
    await assert.rejects(vault.flush(), /fetch failed/)
    assert.equal(vault.hasPendingWrites, true)
    assert.ok(store.raw(path) === first)
    assert.deepEqual(store.parts(), oldParts)
    assert.equal((await load(store)).all()[0]?.content.length, memo.content.length)
    store.writeText = write
    await vault.flush()
    assert.equal(store.parts().length, 2)
    assert.equal((await load(store)).all()[0]?.content.length, long.length * 6)
    assert.equal(vault.hasPendingWrites, false)
  })

  it('does not delete an accepted revision when the final PUT response is lost', async () => {
    const store = new LimitedStore()
    const { vault } = await FlomoVault.create(store, PASSWORD, FAST)
    vault.add(long.repeat(3))
    const write = store.writeText.bind(store)
    store.writeText = async (name, text, options) => {
      const sha = await write(name, text, options)
      if (name === path) throw new TypeError('lost response')
      return sha
    }
    await assert.rejects(vault.flush(), /lost response/)
    assert.equal((await load(store)).all()[0]?.content.length, long.length * 3)
    store.writeText = write
    await vault.flush()
    assert.equal((await load(store)).all().length, 1)
    assert.equal(store.parts().length, 1)
  })

  it('never adopts an incomplete or damaged month and preserves the in-memory draft', async () => {
    const { store, vault, memo } = await largeMonth()
    const piece = store.parts()[0]!
    const { sha, text } = (await store.readText(piece))!
    vault.edit(memo.id, '保留未上传的编辑')
    await store.writeText(piece, (text[0] === 'A' ? 'B' : 'A') + text.slice(1), { sha, message: 'damaged' })
    await assert.rejects(vault.loadAll())
    store.remove(piece)
    await assert.rejects(vault.loadAll(), /不完整/)
    assert.equal(vault.all()[0]?.content, '保留未上传的编辑')
    assert.equal(vault.hasPendingWrites, true)
    await assert.rejects(FlomoVault.reinitialize(store, 'next', FAST), /不完整/)
    assert.ok(store.raw(path))
    await FlomoVault.open(store, PASSWORD)
  })

  it('merges simultaneous edits and retires the rejected upload only', async () => {
    const { store, vault } = await largeMonth()
    const other = await load(store)
    other.add('另一台设备')
    await other.flush()
    vault.add('本机')
    await vault.flush()
    const notes = (await load(store)).all()
    assert.equal(notes.length, 3)
    assert.equal(notes.some(memo => memo.content === '另一台设备'), true)
    assert.equal(notes.some(memo => memo.content === '本机'), true)
    assert.equal(store.parts().length, 1)
  })

  it('refreshes a stale manifest once when a concurrent writer retires its parts', async () => {
    const { store, vault, memo } = await largeMonth()
    const read = store.readText.bind(store)
    const piece = store.parts()[0]
    let merged = false
    store.readText = async name => {
      if (name === piece && !merged) {
        merged = true
        vault.edit(memo.id, '新内容')
        await vault.flush()
      }
      return read(name)
    }
    assert.equal((await load(store)).all()[0]?.content, '新内容')
    assert.equal(merged, true)
  })

  it('exports a standalone backup and archives every piece before replacing a vault', async () => {
    const { store, vault, memo } = await largeMonth()
    const files = new Map<string, string>()
    await vault.backup({
      write: (name, bytes) => files.set(name, new TextDecoder().decode(bytes)),
      signal: new AbortController().signal, progress: () => {},
    })
    const restored = new LimitedStore()
    for (const [name, text] of files) await restored.writeText(name, text, { message: 'restore' })
    assert.ok((await load(restored)).all()[0]?.content === memo.content)
    const original = store.raw('vault.json')!
    const { vault: next, archiveDir } = await FlomoVault.reinitialize(store, 'next', FAST)
    assert.equal(await next.loadAll(), 0)
    assert.equal(store.parts().length, 0)
    const archived = new LimitedStore()
    await archived.writeText('vault.json', original, { message: 'original header' })
    for (const name of store.paths().filter(name => name.startsWith(archiveDir + '/'))) {
      await archived.writeText(name.replace(archiveDir, 'data'), store.raw(name)!, { message: 'restore' })
    }
    assert.ok((await load(archived)).all()[0]?.content === memo.content)
  })
})
