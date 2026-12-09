/**
 * Object storage: the signing is the risky part, so these tests pin the request
 * shape rather than the network.
 *
 * @module @flomo/core/test/r2
 */

import assert from 'node:assert/strict'
import { afterEach, describe, it } from 'node:test'

import { createR2MediaStore, isExternalMediaRef } from '../src/r2.ts'

const originalFetch = globalThis.fetch

afterEach(() => {
  globalThis.fetch = originalFetch
})

/** A config pointed at a fake account endpoint. */
const CONFIG = {
  endpoint: 'https://acc.r2.cloudflarestorage.com',
  bucket: 'notes',
  accessKeyId: 'AKIDEXAMPLE',
  secretAccessKey: 'secret',
  prefix: 'flomo/',
}

interface Call {
  url: string
  method: string
  headers: Record<string, string>
  body?: unknown
}

/**
 * Stub fetch and record the call.
 * @param status - the status to answer with.
 * @returns the recorded calls.
 */
function stub(status = 200): Call[] {
  const calls: Call[] = []
  globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
    calls.push({
      url: String(input),
      method: init?.method ?? 'GET',
      headers: (init?.headers ?? {}) as Record<string, string>,
      body: init?.body,
    })
    return new Response(status === 200 ? new ArrayBuffer(3) : 'nope', { status })
  }) as unknown as typeof fetch
  return calls
}

describe('createR2MediaStore', () => {
  it('paths the upload under the bucket and prefix, and returns a r2/ ref', async () => {
    const calls = stub()
    const store = createR2MediaStore(CONFIG)
    const ref = await store.put('2026-12-09', 'abc.jpg', new Uint8Array([1, 2, 3]))

    assert.equal(ref, 'r2/2026-12-09/abc.jpg')
    assert.equal(isExternalMediaRef(ref), true)
    assert.equal(calls.length, 1)
    assert.equal(calls[0]?.method, 'PUT')
    assert.equal(calls[0]?.url, 'https://acc.r2.cloudflarestorage.com/notes/flomo/2026-12-09/abc.jpg')
  })

  it('signs with the date-scoped credential and the real payload hash', async () => {
    const calls = stub()
    const store = createR2MediaStore(CONFIG)
    await store.put('2026-12-09', 'abc.jpg', new Uint8Array([1, 2, 3]))

    const headers = calls[0]?.headers ?? {}
    const auth = headers['Authorization'] ?? ''
    assert.match(auth, /^AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE\/\d{8}\/auto\/s3\/aws4_request, /)
    assert.match(auth, /SignedHeaders=host;x-amz-content-sha256;x-amz-date/)
    assert.match(auth, /Signature=[0-9a-f]{64}$/)
    // sha256("\x01\x02\x03")
    assert.equal(headers['x-amz-content-sha256'], '039058c6f2c0cb492c533b0a4d14ef77cc0f78abccced5287d84a1a2011cfb81')
    assert.match(headers['x-amz-date'] ?? '', /^\d{8}T\d{6}Z$/)
  })

  it('signs a GET over the empty payload hash', async () => {
    const calls = stub()
    const store = createR2MediaStore(CONFIG)
    await store.get('r2/2026-12-09/abc.jpg')

    assert.equal(calls[0]?.method, 'GET')
    assert.equal(calls[0]?.url, 'https://acc.r2.cloudflarestorage.com/notes/flomo/2026-12-09/abc.jpg')
    assert.equal(
      calls[0]?.headers['x-amz-content-sha256'],
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    )
  })

  it('fails a rejected upload with the status in the message', async () => {
    stub(403)
    const store = createR2MediaStore(CONFIG)
    await assert.rejects(
      () => store.put('2026-12-09', 'abc.jpg', new Uint8Array([1])),
      /HTTP 403/,
    )
  })

  it('fails a missing object rather than returning empty bytes', async () => {
    stub(404)
    const store = createR2MediaStore(CONFIG)
    await assert.rejects(() => store.get('r2/2026-12-09/gone.jpg'), /HTTP 404/)
  })

  it('encodes spaces in object names', async () => {
    const calls = stub()
    const store = createR2MediaStore(CONFIG)
    await store.put('2026-12-09', 'a b.jpg', new Uint8Array([1]))
    assert.match(calls[0]?.url ?? '', /a%20b\.jpg$/)
  })
})
