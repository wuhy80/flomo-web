/**
 * Pasting an image is three different problems in a trench coat: the clipboard
 * may hand over a file, a `data:` URL inside copied HTML, or a remote URL. These
 * tests pin down which shape is recognised as which.
 *
 * @module @flomo/ui/test/image-attach
 */

import assert from 'node:assert/strict'
import { afterEach, describe, it } from 'node:test'

import {
  fileFromImageUrl,
  imageSourcesInHtml,
  readClipboardImages,
} from '../src/image-attach.ts'

const originalFetch = globalThis.fetch

afterEach(() => {
  globalThis.fetch = originalFetch
})

/**
 * Build just enough of a `DataTransfer` for the reader under test.
 * @param parts - the clipboard flavours to expose.
 * @returns the stand-in.
 */
function clipboard(parts: {
  items?: Array<{ kind: string; type: string; file: File | null }>
  files?: File[]
  html?: string
}): DataTransfer {
  const items = (parts.items ?? []).map((item) => ({
    kind: item.kind,
    type: item.type,
    getAsFile: () => item.file,
  }))
  return {
    items,
    files: parts.files ?? [],
    getData: (type: string) => (type === 'text/html' ? (parts.html ?? '') : ''),
  } as unknown as DataTransfer
}

describe('imageSourcesInHtml', () => {
  it('finds double-quoted, single-quoted and bare src attributes', () => {
    const html =
      '<p>x</p><img src="a.png"><img src=\'b.png\'><img alt="c" src=c.png>'
    assert.deepEqual(imageSourcesInHtml(html), ['a.png', 'b.png', 'c.png'])
  })

  it('decodes &amp; so signed URLs survive', () => {
    assert.deepEqual(imageSourcesInHtml('<img src="https://x/y.png?a=1&amp;b=2">'), [
      'https://x/y.png?a=1&b=2',
    ])
  })

  it('ignores pictures that are not images at all', () => {
    assert.deepEqual(imageSourcesInHtml('<p>no pictures here</p>'), [])
  })
})

describe('readClipboardImages', () => {
  it('prefers clipboard items, which is where screenshots arrive', () => {
    const file = new File([new Uint8Array([1, 2, 3])], 'shot.png', { type: 'image/png' })
    const images = readClipboardImages(
      clipboard({ items: [{ kind: 'file', type: 'image/png', file }] }),
    )
    assert.equal(images.length, 1)
    assert.equal(images[0]?.kind, 'file')
  })

  it('falls back to files when items are empty', () => {
    const file = new File([new Uint8Array([1])], 'shot.png', { type: 'image/png' })
    const images = readClipboardImages(clipboard({ files: [file] }))
    assert.equal(images.length, 1)
    assert.equal(images[0]?.kind, 'file')
  })

  it('ignores non-image items and files', () => {
    const text = new File(['hello'], 'a.txt', { type: 'text/plain' })
    const images = readClipboardImages(
      clipboard({ items: [{ kind: 'string', type: 'text/plain', file: null }], files: [text] }),
    )
    assert.deepEqual(images, [])
  })

  it('reads a canvas-rendered image out of copied HTML as a data URL', () => {
    const images = readClipboardImages(
      clipboard({ html: '<img src="data:image/png;base64,AAAA">' }),
    )
    assert.equal(images.length, 1)
    assert.equal(images[0]?.kind, 'data-url')
  })

  it('reads a remote image out of copied HTML as a remote URL', () => {
    const images = readClipboardImages(
      clipboard({ html: '<p>look</p><img src="https://cdn.example.com/a.jpg">' }),
    )
    assert.equal(images.length, 1)
    assert.equal(images[0]?.kind, 'remote-url')
  })

  it('stops at the clipboard items when they already produced an image', () => {
    const file = new File([new Uint8Array([1])], 'shot.png', { type: 'image/png' })
    const images = readClipboardImages(
      clipboard({
        items: [{ kind: 'file', type: 'image/png', file }],
        html: '<img src="https://cdn.example.com/a.jpg">',
      }),
    )
    assert.deepEqual(images.map((image) => image.kind), ['file'])
  })
})

describe('fileFromImageUrl', () => {
  it('fetches a data URL into a named file', async () => {
    globalThis.fetch = (async () =>
      new Response(new Blob([new Uint8Array([1, 2])], { type: 'image/png' }), {
        status: 200,
      })) as unknown as typeof fetch

    const file = await fileFromImageUrl('data:image/png;base64,AAAA')
    assert.ok(file)
    assert.equal(file.type, 'image/png')
    assert.match(file.name, /^pasted\.png$/)
  })

  it('keeps the remote filename', async () => {
    globalThis.fetch = (async () =>
      new Response(new Blob([new Uint8Array([1])], { type: 'image/jpeg' }), {
        status: 200,
      })) as unknown as typeof fetch

    const file = await fileFromImageUrl('https://example.com/pics/cat.jpg')
    assert.equal(file?.name, 'cat.jpg')
  })

  it('returns null for a failed response rather than throwing', async () => {
    globalThis.fetch = (async () => new Response('nope', { status: 404 })) as unknown as typeof fetch
    assert.equal(await fileFromImageUrl('https://example.com/x.png'), null)
  })

  it('returns null for a non-image body', async () => {
    globalThis.fetch = (async () =>
      new Response(new Blob(['<html>'], { type: 'text/html' }), {
        status: 200,
      })) as unknown as typeof fetch
    assert.equal(await fileFromImageUrl('https://example.com/x.png'), null)
  })

  it('returns null when the fetch itself rejects (CORS, offline)', async () => {
    globalThis.fetch = (async () => {
      throw new TypeError('Failed to fetch')
    }) as unknown as typeof fetch
    assert.equal(await fileFromImageUrl('https://example.com/x.png'), null)
  })
})
