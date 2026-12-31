/**
 * The AEAD contract, pinned.
 *
 * Round-trips and the wrong-password path were already tested. What was not
 * was the property the whole design rests on: that a sealed payload altered in
 * transit or at rest — by a single bit — does not open. Until these existed, a
 * change to the cipher configuration that quietly dropped authentication
 * would have passed the suite.
 */

import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { DecryptError, base64ToBytes, bytesToBase64, createVault, open, seal } from '../src/index.ts'
import type { Sealed } from '../src/index.ts'

/** PBKDF2 work factor for tests; the real one takes seconds. */
const FAST = 1_000
const PLAIN = '一条笔记 #标签 🎉 — enough text to span more than one AES block.'

/** A key sealed the way the app seals: derived from a password. */
async function keyFor(): Promise<CryptoKey> {
  return (await createVault('pw', FAST)).key
}

/** The field with one bit flipped. `at` counts from the first byte. */
function flipped(field: string, at: number): string {
  const bytes = base64ToBytes(field)
  const index = Math.min(at, bytes.length - 1)
  bytes[index] = bytes[index]! ^ 0x01
  return bytesToBase64(bytes)
}

/** The field without its last byte. */
function truncated(field: string): string {
  const bytes = base64ToBytes(field)
  return bytesToBase64(bytes.subarray(0, bytes.length - 1))
}

describe('a sealed payload that was tampered with', () => {
  it('opens untouched — which is what makes the rest meaningful', async () => {
    const key = await keyFor()
    assert.equal(await open(key, await seal(key, PLAIN)), PLAIN)
  })

  it('does not open after one bit of the ciphertext is flipped', async () => {
    const key = await keyFor()
    const sealed = await seal(key, PLAIN)
    await assert.rejects(() => open(key, { ...sealed, ct: flipped(sealed.ct, 16) }), DecryptError)
  })

  it('does not open after one bit of the authentication tag is flipped', async () => {
    const key = await keyFor()
    const sealed = await seal(key, PLAIN)
    const tag = base64ToBytes(sealed.ct).length - 1
    await assert.rejects(() => open(key, { ...sealed, ct: flipped(sealed.ct, tag) }), DecryptError)
  })

  it('does not open after one bit of the IV is flipped', async () => {
    const key = await keyFor()
    const sealed = await seal(key, PLAIN)
    await assert.rejects(() => open(key, { ...sealed, iv: flipped(sealed.iv, 0) }), DecryptError)
  })

  it('does not open when the tag is cut short', async () => {
    const key = await keyFor()
    const sealed = await seal(key, PLAIN)
    await assert.rejects(() => open(key, { ...sealed, ct: truncated(sealed.ct) }), DecryptError)
  })

  it('does not open when its IV is swapped for another payload’s', async () => {
    const key = await keyFor()
    const first = await seal(key, '第一条')
    const second = await seal(key, '第二条')
    const swapped: Sealed = { iv: first.iv, ct: second.ct }
    await assert.rejects(() => open(key, swapped), DecryptError)
  })
})
