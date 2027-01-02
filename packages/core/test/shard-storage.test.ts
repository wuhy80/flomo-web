import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { FlomoVault, base64ToBytes, importVaultKey, monthOf, readVaultFiles, seal, type TextStore } from '../src/index.ts'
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
    const extra = vault.add(long)
    await vault.flush()
    assert.equal(JSON.parse(store.raw(path)!).v, 1)
    assert.equal(store.parts().length, 0)

    const expanded = vault.edit(extra.id, long.repeat(3) + '末尾')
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
    assert.equal(await offline.loadFiles(await readVaultFiles(store, files)), 1)
    assert.equal(count, 0)
    assert.equal(offline.all().find(m => m.id === extra.id)?.content === expanded.content, true)
    offline.edit(extra.id, '精简')
    await offline.flush()
    assert.equal(JSON.parse(store.raw(path)!).v, 1)
    assert.equal(store.parts().length, 0)
    assert.equal((await load(store)).all().length, 1)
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
    // Two pieces for the oversized note and one for the smaller captures.
    assert.equal(JSON.parse(store.raw(path)!).v, 3)
    assert.equal(store.parts().length, 3)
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

async function grouped(count = 3) {
  const store = new LimitedStore()
  const { vault } = await FlomoVault.create(store, PASSWORD, FAST)
  const notes = Array.from({ length: count }, (_, i) => vault.add(long.slice(0, -1) + i))
  await vault.flush()
  assert.equal(JSON.parse(store.raw(path)!).v, 3)
  return { store, vault, notes }
}

describe('incremental encrypted groups', () => {
  it('writes and fetches only one changed group plus its index among ten 100,000-character notes', async () => {
    const { store, vault, notes } = await grouped(10)
    const parts = store.parts()
    assert.equal(parts.length, 10)
    const before = await readVaultFiles(store)
    assert.deepEqual(before.months[month], store.cache)
    assert.ok(!store.cache?.text.includes('长文测试'))
    const root = store.raw(path)!
    assert.ok(!notes.some(memo => root.includes(memo.id)))
    const reader = await FlomoVault.open(store, PASSWORD)
    await reader.loadFiles(before)
    const untouched = reader.all().find(m => m.id === notes[9]!.id)
    store.writes.length = 0
    const edit = vault.edit(notes[2]!.id, notes[2]!.content + '字')
    await vault.flush()
    assert.equal(store.writes.length, 2)
    assert.ok(store.writes[0]!.startsWith('data/parts/'))
    assert.equal(store.writes[1], path)
    assert.equal(store.parts().length, 10)
    assert.equal(store.parts().filter(p => parts.includes(p)).length, 9)
    const wireBytes = store.writes.reduce((n, file) => n + Buffer.from(store.raw(file)!).toString('base64').length, 0)
    assert.ok(wireBytes < 540_000, 'the unchanged 900,000 characters should not be re-uploaded')
    const reads: string[] = []
    const read = store.readText.bind(store)
    store.readText = async name => {
      if (name.startsWith('data/')) reads.push(name)
      return read(name)
    }
    const after = await readVaultFiles(store, before)
    assert.deepEqual(reads, [path, store.writes[0]])
    assert.deepEqual(after.months[month], store.cache)
    await reader.loadFiles(after, undefined, true)
    assert.equal(reader.all().find(m => m.id === untouched?.id), untouched)
    assert.equal(reader.all().find(m => m.id === edit.id)?.content === edit.content, true)
    reads.length = 0
    const offline = await FlomoVault.open(store, PASSWORD)
    assert.equal(await offline.loadFiles(await readVaultFiles(store, after)), 10)
    assert.equal(reads.length, 0)
    store.writes.length = 0
    offline.edit(notes[3]!.id, '更新')
    await offline.flush()
    assert.equal(store.writes.length, 2)
    assert.equal((await load(store)).all().find(m => m.id === notes[3]!.id)?.content, '更新')
  })

  it('returns to one file after separately shortening large notes', async () => {
    const { store, vault, notes } = await grouped()
    for (const [i, note] of notes.entries()) {
      vault.edit(note.id, '短文' + i)
      await vault.flush()
    }
    assert.equal(JSON.parse(store.raw(path)!).v, 1)
    assert.equal(store.parts().length, 0)
    assert.deepEqual((await load(store)).all().map(m => m.content).sort(), ['短文0', '短文1', '短文2'])
  })

  it('batches short notes, isolates growing groups, and keeps appending into the tail', async () => {
    const store = new LimitedStore()
    const { vault } = await FlomoVault.create(store, PASSWORD, FAST)
    const notes = Array.from({ length: 60 }, (_, i) => vault.add('文'.repeat(2000) + i))
    await vault.flush()
    assert.equal(store.parts().length, 2)
    const first = store.parts()
    store.writes.length = 0
    vault.edit(notes[0]!.id, long)
    await vault.flush()
    assert.equal(store.parts().length, 3)
    assert.equal(store.parts().filter(p => first.includes(p)).length, 1)
    for (let i = 0; i < 3; i++) {
      store.writes.length = 0
      vault.add('随笔' + i)
      await vault.flush()
      assert.equal(store.parts().length, 3)
      assert.equal(store.writes.length, 2)
    }
    assert.equal((await load(store)).all().length, 63)
  })

  for (const version of [1, 2]) {
    it(`keeps an old multi-note v${version} month readable and migrates on the next edit`, async () => {
      const store = new LimitedStore()
      const { vault } = await FlomoVault.create(store, PASSWORD, FAST)
      const key = await importVaultKey(base64ToBytes(vault.rawKeyBase64))
      const notes = Array.from({ length: version + 1 }, (_, i) => vault.add(long + i))
      const { iv, ct } = await seal(key, JSON.stringify(notes))
      const header = { v: version, iv, month, updatedAt: new Date().toISOString() }
      const old = version === 1 ? { ...header, ct } : { ...header, head: ct.slice(0, 990_000), length: ct.length }
      const part = `data/parts/${month}/${iv.replaceAll('+', '-').replaceAll('/', '_')}/1.part`
      if (version === 2) await store.writeText(part, ct.slice(990_000), { message: 'legacy part' })
      await store.writeText(path, JSON.stringify(old), { message: 'legacy root' })
      const loaded = await load(store)
      assert.equal(loaded.all().length, notes.length)
      assert.equal(JSON.parse(store.raw(path)!).v, version)
      loaded.edit(notes[0]!.id, '保留旧库')
      await loaded.flush()
      assert.equal(JSON.parse(store.raw(path)!).v, 3)
      assert.equal(store.raw(part), undefined)
      const migrated = await load(store)
      assert.equal(migrated.all().find(m => m.id === notes[0]!.id)?.content, '保留旧库')
      assert.ok(migrated.all().find(m => m.id === notes[1]!.id)?.content === notes[1]!.content)
    })
  }

  it('keeps the old revision usable on failed staging and the new one usable on a lost acknowledgement', async () => {
    const { vault, store, notes } = await grouped()
    const old = store.parts()
    const write = store.writeText.bind(store)
    let staged = 0
    store.writeText = async (name, text, options) => {
      if (name.endsWith('.part') && ++staged === 2) throw TypeError('stage interrupted')
      return write(name, text, options)
    }
    vault.edit(notes[0]!.id, '一')
    vault.edit(notes[2]!.id, '三')
    await assert.rejects(vault.flush(), /stage interrupted/)
    assert.deepEqual(store.parts(), old)
    assert.ok((await load(store)).all().every(m => m.content.length === long.length))
    store.writeText = async (name, text, options) => {
      const sha = await write(name, text, options)
      if (name === path) throw TypeError('reply lost')
      return sha
    }
    await assert.rejects(vault.flush(), /reply lost/)
    const committed = await load(store)
    assert.equal(committed.all().filter(m => ['一', '三'].includes(m.content)).length, 2)
    store.writeText = write
    await vault.flush()
    assert.equal(vault.conflictCopies, 0)
    assert.equal((await load(store)).all().length, 3)
  })

  it('authenticates index ordering and every group before replacing live memos', async () => {
    const { store, vault, notes } = await grouped()
    const original = (await store.readText(path))!
    const index = JSON.parse(original.text)
    index.groups.reverse()
    const sha = await store.writeText(path, JSON.stringify(index), { sha: original.sha, message: 'broken index' })
    vault.edit(notes[0]!.id, '未同步')
    await assert.rejects(vault.loadAll(), /索引/)
    await store.writeText(path, original.text, { sha, message: 'restored index' })
    const name = store.parts()[1]!
    const piece = (await store.readText(name))!
    const broken = (piece.text[0] === 'A' ? 'B' : 'A') + piece.text.slice(1)
    await store.writeText(name, broken, { sha: piece.sha, message: 'broken ciphertext' })
    await assert.rejects(vault.loadAll(), /解密失败/)
    store.remove(name)
    await assert.rejects(vault.loadAll(), /不完整/)
    await assert.rejects(FlomoVault.reinitialize(store, 'new', FAST), /不完整/)
    assert.equal(vault.all().find(m => m.id === notes[0]!.id)?.content, '未同步')
    assert.equal(vault.hasPendingWrites, true)
  })

  it('reuses unrelated groups when retrying concurrent writes and preserves conflicting bodies', async () => {
    const { vault, store, notes } = await grouped()
    const other = await load(store)
    const initial = store.parts()
    vault.edit(notes[0]!.id, 'A')
    other.edit(notes[1]!.id, 'B')
    await vault.flush()
    await other.flush()
    const merged = await load(store)
    assert.equal(merged.conflictCopies, 0)
    assert.equal(merged.all().filter(m => ['A', 'B'].includes(m.content)).length, 2)
    assert.equal(store.parts().filter(p => initial.includes(p)).length, 1)
    assert.equal(store.parts().length, 3)
    vault.edit(notes[0]!.id, '甲')
    other.edit(notes[0]!.id, '乙')
    await vault.flush()
    await other.flush()
    const conflict = await load(store)
    assert.equal(conflict.conflictCopies, 1)
    assert.equal(conflict.all().filter(m => ['甲', '乙'].includes(m.content)).length, 2)
  })

  it('restores multi-piece groups from backups and archives after reinitialization', async () => {
    const { store, vault, memo } = await largeMonth()
    vault.add('附加一篇')
    await vault.flush()
    const archive = new LimitedStore()
    const backup = new Map<string, string>()
    await vault.backup({
      signal: new AbortController().signal, progress: () => {},
      write: (name, bytes) => backup.set(name, new TextDecoder().decode(bytes)),
    })
    for (const [name, text] of backup) await archive.writeText(name, text, { message: 'restore' })
    assert.equal((await load(archive)).all().length, 2)
    const restored = new LimitedStore()
    await restored.writeText('vault.json', store.raw('vault.json')!, { message: 'header' })
    const { archiveDir } = await FlomoVault.reinitialize(store, 'next', FAST)
    assert.equal(store.parts().length, 0)
    for (const name of store.paths().filter(name => name.startsWith(archiveDir + '/'))) {
      await restored.writeText(name.replace(archiveDir, 'data'), store.raw(name)!, { message: 'restore' })
    }
    const recovered = await load(restored)
    assert.equal(recovered.all().length, 2)
    assert.ok(recovered.all().find(m => m.id === memo.id)?.content === memo.content)
  })
})
