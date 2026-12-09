/**
 * Where a pasted image lands: the repository, or the bucket once one is
 * configured. Both must keep reading, because a notebook switches midway.
 *
 * @module @flomo/core/test/media
 */

import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { FlomoVault, isExternalMediaRef } from '../src/index.ts'
import type { ExternalMediaStore } from '../src/index.ts'
import { MemoryStore } from '@flomo/core/testing'

const FAST = 1_000
const PASSWORD = 'correct horse battery staple'

/** A media sink that keeps the bytes in memory and reports what it saw. */
function fakeMedia(): ExternalMediaStore & { puts: Array<{ day: string; name: string }> } {
  const blobs = new Map<string, Uint8Array>()
  const puts: Array<{ day: string; name: string }> = []
  return {
    puts,
    async put(day, name, bytes) {
      puts.push({ day, name })
      blobs.set(`r2/${day}/${name}`, bytes)
      return `r2/${day}/${name}`
    },
    async get(ref) {
      const bytes = blobs.get(ref)
      if (bytes === undefined) throw new Error('missing')
      return bytes
    },
  }
}

describe('images without a bucket', () => {
  it('files the ciphertext in the repository and reads it back', async () => {
    const store = new MemoryStore()
    const { vault } = await FlomoVault.create(store, PASSWORD, FAST)
    const ref = await vault.addImage(new Uint8Array([1, 2, 3]), 'image/png', '2026-12-09')

    assert.equal(ref, ref.replace(/^r2\//, ''), 'a repository ref carries no prefix')
    assert.match(ref, /^2026-12-09\/[\w-]+\.jpg$/)
    assert.ok(store.raw(`media/${ref}`), 'the sealed payload is in the repository')

    const read = await vault.readImage(ref)
    assert.deepEqual([...read.bytes], [1, 2, 3])
    assert.equal(read.mime, 'image/png')
  })
})

describe('images with a bucket', () => {
  it('uploads the sealed payload and returns a r2/ ref', async () => {
    const store = new MemoryStore()
    const { vault } = await FlomoVault.create(store, PASSWORD, FAST)
    const media = fakeMedia()
    vault.attachMediaStore(media)

    const ref = await vault.addImage(new Uint8Array([9, 9]), 'image/jpeg', '2026-12-09')

    assert.equal(isExternalMediaRef(ref), true)
    assert.match(ref, /^r2\/2026-12-09\/[\w-]+\.jpg$/)
    assert.equal(media.puts.length, 1)
    // Nothing new in the repository: that is the entire point.
    assert.equal(
      store.paths().filter((path) => path.startsWith('media/')).length,
      0,
    )

    const read = await vault.readImage(ref)
    assert.deepEqual([...read.bytes], [9, 9])
    assert.equal(read.mime, 'image/jpeg')
  })

  it('still reads a repository ref after the bucket is enabled', async () => {
    const store = new MemoryStore()
    const { vault } = await FlomoVault.create(store, PASSWORD, FAST)
    const old = await vault.addImage(new Uint8Array([7]), 'image/png', '2026-12-01')

    vault.attachMediaStore(fakeMedia())
    const read = await vault.readImage(old)
    assert.deepEqual([...read.bytes], [7])
  })

  it('refuses an r2 ref when no bucket is configured on this device', async () => {
    const store = new MemoryStore()
    const { vault } = await FlomoVault.create(store, PASSWORD, FAST)
    await assert.rejects(() => vault.readImage('r2/2026-12-09/abc.jpg'), /对象存储/)
  })
})
