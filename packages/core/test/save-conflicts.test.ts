/**
 * Saving against another device.
 *
 * The repository is shared by every client the user has open — the web app on
 * a phone, a tab left up for days, the DSH panel, an MCP server — and each of
 * them holds the shard shas it read at unlock. A save that lost a race is the
 * *normal* multi-device case, not an edge. Until these behaviours existed,
 * such a save failed on the stale sha, and so did every retry, until the next
 * unlock.
 *
 * Two vaults over one `MemoryStore` stand in for two devices. `MemoryStore`
 * enforces the same optimistic-concurrency contract as GitHub, so a write that
 * presents a stale sha really is refused here.
 */

import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { MemoryStore } from '@flomo/core/testing'

import { FlomoVault, GitHubConflictError, GitHubError, monthOf } from '../src/index.ts'
import type { TextStore } from '../src/index.ts'

const PASSWORD = 'correct horse battery staple'
/** PBKDF2 work factor for tests; the real one takes seconds per unlock. */
const FAST = 1_000

/** Long enough for the next timestamp to be strictly later. */
const pause = () => new Promise<void>((resolve) => setTimeout(resolve, 5))

/** Open the same repository as a second device, with everything loaded.
 *
 * The header carries the test work factor, so a plain open is a fast one. */
async function otherDevice(store: TextStore): Promise<FlomoVault> {
  const vault = await FlomoVault.open(store, PASSWORD)
  await vault.loadAll()
  return vault
}

/** What a device opening the repository now would read: memo bodies, sorted. */
async function storedMemos(store: TextStore): Promise<string[]> {
  const vault = await otherDevice(store)
  return vault.all().map((memo) => memo.content).sort()
}

/** A repository whose writes can be made to fail, or to be beaten to it. */
class Line implements TextStore {
  /** Writes attempted since the last reset. */
  attempts = 0
  /** Refuse every write the way a dropped connection does. */
  offline = false
  /** Fail shard writes with this, the way an oversized shard fails. */
  refuse: Error | undefined
  /** Runs just before a shard write lands — another device saving first. */
  beforeShardWrite: (() => Promise<void>) | undefined
  private readonly inner: MemoryStore

  /** @param inner - where the files really live. */
  constructor(inner: MemoryStore) {
    this.inner = inner
  }

  /** {@inheritDoc TextStore.readText} */
  readText(path: string) {
    return this.inner.readText(path)
  }

  /** {@inheritDoc TextStore.listDir} */
  listDir(dir: string) {
    return this.inner.listDir(dir)
  }

  /** {@inheritDoc TextStore.writeText} */
  async writeText(path: string, text: string, options: { sha?: string; message: string }): Promise<string> {
    this.attempts += 1
    if (this.offline) throw new TypeError('fetch failed')
    if (path.startsWith('data/')) {
      if (this.refuse) throw this.refuse
      if (this.beforeShardWrite) await this.beforeShardWrite()
    }
    return this.inner.writeText(path, text, options)
  }
}

describe('saving against another device', () => {
  it("brings in the other device's memo instead of failing on the stale sha", async () => {
    const store = new MemoryStore()
    const { vault } = await FlomoVault.create(store, PASSWORD, FAST)
    const mine = vault.add('来自 A')
    await vault.flush()

    const other = await otherDevice(store)
    other.add('来自 B')
    await other.flush()

    vault.edit(mine.id, '来自 A，改过了')
    assert.deepEqual(await vault.flush(), [monthOf(new Date())], 'the save lands, on the retry')
    assert.equal(vault.hasPendingWrites, false)
    assert.deepEqual(await storedMemos(store), ['来自 A，改过了', '来自 B'])
  })

  it('keeps both versions of concurrent edits, regardless of upload order', async () => {
    const store = new MemoryStore()
    const { vault } = await FlomoVault.create(store, PASSWORD, FAST)
    const memo = vault.add('原文')
    await vault.flush()
    const other = await otherDevice(store)

    // The other device edits first and saves first…
    other.edit(memo.id, '别处先改')
    await other.flush()
    await pause()
    // …but this device's edit is the later one, though it saves after.
    vault.edit(memo.id, '这里后改')
    await vault.flush()
    assert.deepEqual(await storedMemos(store), ['别处先改', '这里后改'].sort())

    // And the other way round: the device that saves last is not always right.
    const stale = await otherDevice(store)
    const quick = await otherDevice(store)
    stale.edit(memo.id, '这里先改')
    await pause()
    quick.edit(memo.id, '别处后改')
    await quick.flush()
    await stale.flush()
    assert.deepEqual(await storedMemos(store), ['这里后改', '这里先改', '别处后改'].sort())
  })

  it('ranks a delete by when it happened, not by the edit it follows', async () => {
    const store = new MemoryStore()
    const { vault } = await FlomoVault.create(store, PASSWORD, FAST)
    const edited = vault.add('先被别处编辑，再在这里删除')
    const deleted = vault.add('先被别处删除，再在这里编辑')
    await vault.flush()
    const other = await otherDevice(store)

    other.edit(edited.id, '别处的编辑')
    other.trash(deleted.id)
    await other.flush()
    await pause()
    // Moving to the trash does not rewrite the memo, so this only ranks
    // correctly if the delete is dated by `deletedAt`.
    vault.trash(edited.id)
    vault.edit(deleted.id, '这里的编辑')
    await vault.flush()

    const fresh = await otherDevice(store)
    assert.deepEqual(fresh.all().map((memo) => memo.content), ['这里的编辑'], 'the later delete held, the later edit brought its memo back')
    assert.deepEqual(fresh.trashed().map((memo) => memo.content), ['别处的编辑'], 'and nothing was lost, only filed')
  })

  it('lets the rest of the save through when one file will not write', async () => {
    const memory = new MemoryStore()
    const line = new Line(memory)
    const { vault } = await FlomoVault.create(line, PASSWORD, FAST)
    vault.add('这个月存不出去')
    vault.addTodo('但这条待办能存')
    line.refuse = new GitHubError('文件体积 1200000 字节，超过上限。', 413, 'data/x.json')

    await assert.rejects(
      () => vault.flush(),
      (error: unknown) => error instanceof GitHubError && error.status === 413,
    )
    assert.deepEqual(vault.dirtyMonths, [monthOf(new Date())], 'the month stays pending')
    assert.ok(memory.raw('todo.json'), 'the checklist was written anyway')
  })

  it('stops at the first failure that is about the connection, not the file', async () => {
    const memory = new MemoryStore()
    const line = new Line(memory)
    const { vault } = await FlomoVault.create(line, PASSWORD, FAST)
    vault.add('笔记')
    vault.addTodo('待办')
    vault.addTag('标签')
    line.offline = true
    line.attempts = 0

    await assert.rejects(() => vault.flush(), TypeError)
    assert.equal(line.attempts, 1, 'the checklist and the tags would only have waited out the same failure')

    line.offline = false
    await vault.flush()
    assert.equal(vault.hasPendingWrites, false, 'and everything is still there to save once the line is back')
  })

  it('reports a month still contested after the retry, and keeps it pending', async () => {
    const memory = new MemoryStore()
    const line = new Line(memory)
    const { vault } = await FlomoVault.create(line, PASSWORD, FAST)
    vault.add('A 的第一条')
    await vault.flush()
    const other = await otherDevice(memory)

    // The other device saves this month right before each of A's attempts.
    line.beforeShardWrite = async () => {
      other.add('B 抢先存入')
      await other.flush()
    }
    vault.add('A 的第二条')
    await assert.rejects(() => vault.flush(), GitHubConflictError)
    assert.deepEqual(vault.dirtyMonths, [monthOf(new Date())], 'one retry, then the conflict is the user’s to see')

    line.beforeShardWrite = undefined
    await vault.flush()
    assert.equal(vault.hasPendingWrites, false)
    assert.equal((await storedMemos(memory)).length, 4, 'both of A’s and both of B’s')
  })

  it('leaves a remote copy it cannot open in place', async () => {
    const store = new MemoryStore()
    const { vault } = await FlomoVault.create(store, PASSWORD, FAST)
    const memo = vault.add('原文')
    await vault.flush()
    const month = monthOf(new Date())
    const path = `data/${month}.json`
    const current = await store.readText(path)
    const damaged = `{"v":1,"month":"${month}","iv":"a","ct":"b"}`
    await store.writeText(path, damaged, { sha: current?.sha, message: 'damaged upload' })

    vault.edit(memo.id, 'A 的修改')
    await assert.rejects(
      () => vault.flush(),
      (error: unknown) => {
        assert.ok(error instanceof GitHubConflictError)
        assert.match(error.message, /未覆盖/)
        return true
      },
    )
    assert.equal(store.raw(path), damaged, 'a copy that does not open may be the only one there is')
    assert.deepEqual(vault.dirtyMonths, [month])
  })

  it('recreates a month the other device removed', async () => {
    const store = new MemoryStore()
    const { vault } = await FlomoVault.create(store, PASSWORD, FAST)
    const memo = vault.add('还在编辑的笔记')
    await vault.flush()
    const month = monthOf(new Date())

    assert.ok(store.remove(`data/${month}.json`))
    vault.edit(memo.id, '编辑后的笔记')
    await vault.flush()
    assert.deepEqual(await storedMemos(store), ['编辑后的笔记'])
  })

  it("brings in tasks the other device added, without dropping this device's", async () => {
    const store = new MemoryStore()
    const { vault } = await FlomoVault.create(store, PASSWORD, FAST)
    const other = await otherDevice(store)
    other.addTodo('别处新建的任务')
    await other.flush()

    vault.addTodo('这里新建的任务')
    await vault.flush()
    const titles = (await otherDevice(store)).todos().map((todo) => todo.content).sort()
    assert.deepEqual(titles, ['别处新建的任务', '这里新建的任务'])
  })

  it('keeps the hand-added tags of both devices', async () => {
    const store = new MemoryStore()
    const { vault } = await FlomoVault.create(store, PASSWORD, FAST)
    vault.addTag('甲')
    await vault.flush()
    const other = await otherDevice(store)
    other.addTag('乙')
    await other.flush()

    vault.addTag('丙')
    await vault.flush()
    assert.deepEqual((await otherDevice(store)).addedTags().sort(), ['乙', '丙', '甲'].sort())
  })
})
