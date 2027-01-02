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
  it('can retry a lost acknowledgement, but refuses to overwrite other bytes', async () => {
    const store = new MemoryStore()
    const { vault } = await FlomoVault.create(store, PASSWORD, FAST)
    const { ref, payload } = await vault.prepareAttachment(new Uint8Array([12]), 'image/png')
    assert.equal(store.raw('media/' + ref), undefined)
    assert.equal(await vault.uploadAttachment(ref, payload), ref)
    assert.equal(await vault.uploadAttachment(ref, payload), ref)
    await assert.rejects(vault.uploadAttachment(ref, new Uint8Array([13])), /已存在/)
    assert.deepEqual([...(await vault.readImage(ref)).bytes], [12])
  })

  it('can back up a note with an image that is still in the local queue', async () => {
    const store = new MemoryStore()
    const { vault } = await FlomoVault.create(store, PASSWORD, FAST)
    const { ref, payload } = await vault.prepareAttachment(new Uint8Array([12]), 'image/png')
    vault.add('离线草稿\n![图](' + ref + ')')
    const files = new Map<string, Uint8Array>()
    await vault.backup({ signal: new AbortController().signal, progress() {},
      write(path, bytes) { files.set(path, bytes) } }, async name => name === ref ? payload : undefined)
    assert.deepEqual(files.get('media/' + ref), payload)
    assert.equal(store.raw('media/' + ref), undefined)
  })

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
  it('keeps the original storage destination when an offline image is retried', async () => {
    const store = new MemoryStore()
    const { vault } = await FlomoVault.create(store, PASSWORD, FAST)
    const media = fakeMedia()
    const repoImage = await vault.prepareAttachment(new Uint8Array([1]), 'image/png')
    vault.attachMediaStore(media)
    const bucketImage = await vault.prepareAttachment(new Uint8Array([2]), 'image/png')
    await vault.uploadAttachment(repoImage.ref, repoImage.payload)
    assert.equal(media.puts.length, 0)
    vault.attachMediaStore(null)
    await assert.rejects(vault.uploadAttachment(bucketImage.ref, bucketImage.payload), /对象存储/)
    vault.attachMediaStore(media)
    assert.equal(await vault.uploadAttachment(bucketImage.ref, bucketImage.payload), bucketImage.ref)
    assert.equal(media.puts.length, 1)
    assert.deepEqual([...(await vault.readImage(bucketImage.ref)).bytes], [2])
    assert.deepEqual([...(await vault.readImage(repoImage.ref)).bytes], [1])
  })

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

describe('replacing an image in place', () => {
  it('rewrites repository bytes under the same ref', async () => {
    const store = new MemoryStore()
    const { vault } = await FlomoVault.create(store, PASSWORD, FAST)
    const ref = await vault.addImage(new Uint8Array([1, 2, 3]), 'image/png', '2026-12-09')

    await vault.replaceImage(ref, new Uint8Array([9, 9]), 'image/webp')

    const read = await vault.readImage(ref)
    assert.deepEqual([...read.bytes], [9, 9])
    assert.equal(read.mime, 'image/webp')
  })

  it('replaces the object when the ref lives in a bucket', async () => {
    const store = new MemoryStore()
    const { vault } = await FlomoVault.create(store, PASSWORD, FAST)
    const media = fakeMedia()
    vault.attachMediaStore(media)
    const ref = await vault.addImage(new Uint8Array([1, 2, 3]), 'image/png', '2026-12-09')

    await vault.replaceImage(ref, new Uint8Array([4, 4]), 'image/webp')

    const read = await vault.readImage(ref)
    assert.deepEqual([...read.bytes], [4, 4])
    assert.equal(read.mime, 'image/webp')
    assert.equal(media.puts.length, 2, 'the second put overwrote the same name')
  })
})

describe('reading stored payloads for stats', () => {
  it('returns the sealed envelope and sha for a repository image', async () => {
    const store = new MemoryStore()
    const { vault } = await FlomoVault.create(store, PASSWORD, FAST)
    const ref = await vault.addImage(new Uint8Array([1, 2, 3]), 'image/png', '2026-12-09')

    const stored = await vault.readStoredPayload(ref)
    assert.match(stored.sha ?? '', /^sha-/)
    const parsed = JSON.parse(new TextDecoder().decode(stored.bytes)) as Record<string, unknown>
    assert.equal(parsed.v, 1)
    assert.equal(parsed.mime, 'image/png')
    assert.ok(stored.bytes.length > 3, 'the stored form is larger than the picture itself')
  })

  it('returns the bucket payload and no sha for an r2 image', async () => {
    const store = new MemoryStore()
    const { vault } = await FlomoVault.create(store, PASSWORD, FAST)
    vault.attachMediaStore(fakeMedia())
    const ref = await vault.addImage(new Uint8Array([1, 2, 3]), 'image/webp', '2026-12-09')

    const stored = await vault.readStoredPayload(ref)
    assert.equal(stored.sha, undefined)
    const parsed = JSON.parse(new TextDecoder().decode(stored.bytes)) as Record<string, unknown>
    assert.equal(parsed.mime, 'image/webp')
  })
})

describe('migrating repository media', () => {
  /** Build a vault with one inline ref and one legacy attachments entry. */
  async function seeded(): Promise<{
    store: MemoryStore
    vault: FlomoVault
    inline: string
    legacy: string
  }> {
    const store = new MemoryStore()
    const { vault } = await FlomoVault.create(store, PASSWORD, FAST)
    const inline = await vault.addImage(new Uint8Array([1]), 'image/png', '2026-12-01')
    const legacy = await vault.addImage(new Uint8Array([2]), 'image/png', '2026-12-02')
    vault.add(`看图 ![图片](${inline}) #日记`, [legacy])
    await vault.flush()
    return { store, vault, inline, legacy }
  }

  it('finds refs in the body and in the older attachments list, once each', async () => {
    const { vault, inline, legacy } = await seeded()
    const refs = vault.imageRefs()
    assert.deepEqual(new Set(refs), new Set([inline, legacy]))
    assert.equal(refs.length, 2)
  })

  it('leaves code, literal paths, external URLs and existing bucket refs intact', async () => {
    const { vault, inline, legacy } = await seeded()
    const literal = [inline, '`![](' + inline + ')`', '![url](https://example.org/' + inline + ')',
      '![bucket](r2/' + inline + ')', '```md', '![](2026-12-03/other.jpg)', '```'].join('\n')
    const memo = vault.add(literal + '\n![alt](' + inline + '){width=320}')
    assert.deepEqual(new Set(vault.imageRefs()), new Set([inline, legacy, 'r2/' + inline]))
    const target = 'r2/2026-12-01/new.jpg'
    vault.rewriteMediaRefs(new Map([[inline, target]]))
    assert.equal(vault.all().find(m => m.id === memo.id)?.content, literal + '\n![alt](' + target + '){width=320}')
  })

  it('reads the sealed bytes without decrypting them', async () => {
    const { vault, inline } = await seeded()
    const { bytes, sha } = await vault.readSealedMedia(inline)
    assert.ok(bytes.length > 0)
    assert.match(sha, /^sha-/)
  })

  it('rewrites both kinds of ref and drops the old blobs', async () => {
    const { store, vault, inline, legacy } = await seeded()
    const inlineSha = (await vault.readSealedMedia(inline)).sha
    const legacySha = (await vault.readSealedMedia(legacy)).sha

    const replacements = new Map([
      [inline, `r2/${inline}`],
      [legacy, `r2/${legacy}`],
    ])
    const changed = vault.rewriteMediaRefs(replacements)
    assert.equal(changed, 1, 'one memo carried both refs')

    const memo = vault.all()[0]
    assert.match(memo?.content ?? '', /r2\/2026-12-01\//)
    assert.deepEqual(memo?.images, [`r2/${legacy}`])

    await vault.flush()
    // Deletion is a separate, explicit step — exactly what the migration does
    // after the rewritten refs are safely persisted.
    assert.equal(await vault.dropRepositoryMedia(inline, inlineSha), true)
    assert.equal(await vault.dropRepositoryMedia(legacy, legacySha), true)
    assert.equal(store.raw(`media/${inline}`), undefined, 'the body ref blob is gone')
    assert.equal(store.raw(`media/${legacy}`), undefined, 'the attachment blob is gone')
  })
})

