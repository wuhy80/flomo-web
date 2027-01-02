import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { FlomoVault } from '../src/index.ts'
import { MemoryStore } from '../src/testing.ts'

async function fork() {
  const store = new MemoryStore()
  const { vault } = await FlomoVault.create(store, 'test', 1000)
  const first = vault.add('初稿', ['shared'])
  await vault.flush()
  const remote = vault.edit(first.id, '修改一')
  vault.applyChanges({ memos: [{ id: first.id, before: first,
    after: { ...first, content: '修改二', images: ['shared', 'local'] } }] })
  await vault.flush()
  const copy = vault.all().find(m => m.conflictOf)!
  assert.equal(copy.conflictOf, first.id)
  assert.equal(vault.conflictCopies, 1)
  return { vault, remote, copy }
}

describe('reviewing conflicts', () => {
  it('keeps both notes without a warning after reopening', async () => {
    const { vault, copy } = await fork()
    vault.resolveConflict(copy)
    await vault.flush()
    await vault.loadAll()
    assert.equal(vault.conflictCopies, 0)
    assert.deepEqual(vault.all().map(m => m.content).sort(), ['修改一', '修改二'].sort())
  })

  it('protects concurrent edits, merges all attachments once and retains the reviewed copy in trash', async () => {
    const { vault, remote, copy } = await fork()
    assert.throws(() => vault.resolveConflict(copy, remote, '  '))
    const next = vault.edit(copy.id, '修改三')
    assert.throws(() => vault.resolveConflict(copy, remote, '失效'), /副本/)
    assert.equal(vault.conflictCopies, 1)
    vault.resolveConflict(next, remote, '整理后 #重要')
    await vault.flush()
    await vault.loadAll()
    assert.equal(vault.conflictCopies, 0)
    assert.deepEqual(vault.all()[0]?.images, ['shared', 'local'])
    assert.deepEqual(vault.all()[0]?.tags, ['重要'])
    assert.equal(vault.trashed()[0]?.content, '修改三')
    assert.equal(vault.restore(copy.id), true)
    assert.equal(vault.conflictCopies, 0)
  })
})
