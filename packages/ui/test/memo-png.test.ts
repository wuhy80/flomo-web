import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { memoPng, pngPages } from '../src/memo-png.ts'

describe('local PNG export', () => {
  it('keeps a short memo together and balances the last two pages', () => {
    assert.deepEqual(pngPages(4000, []), [[0, 4000]])
    assert.deepEqual(pngPages(4001, []), [[0, 2001], [2001, 4001]])
    assert.deepEqual(pngPages(8001, []), [[0, 4000], [4000, 6001], [6001, 8001]])
  })

  it('does not cut through overlapping line boxes, images or table rows', () => {
    assert.deepEqual(pngPages(180, [[99, 120], [80, 91], [90, 99], [93, 104]], 100),
      [[0, 80], [80, 180]])
    assert.deepEqual(pngPages(180, [[80, 100], [100, 140]], 100), [[0, 100], [100, 180]])
    assert.deepEqual(pngPages(120, [[30, 65]], 100), [[0, 65], [65, 120]])
  })

  it('covers every row exactly once even when one picture is taller than a canvas', () => {
    assert.deepEqual(pngPages(8130, [[30, 8100]]), [[0, 4000], [4000, 6065], [6065, 8130]])
    for (const height of [101, 119, 200, 401, 1201, 3120]) {
      const pages = pngPages(height, [[0, height]], 100)
      let next = 0
      for (const [top, bottom] of pages) {
        assert.equal(top, next)
        assert.ok(bottom > top && bottom - top <= 100)
        next = bottom
      }
      assert.equal(next, height)
    }
  })

  it('rejects unavailable layouts, excessive height and unresolved remote images', async () => {
    assert.throws(() => pngPages(0, []), /测量/)
    assert.throws(() => pngPages(NaN, []), /测量/)
    assert.throws(() => pngPages(128001, []), /过大/)
    const root = { offsetWidth: 420, offsetHeight: 310, querySelectorAll: () => [{ src: 'https://example.org/a.png' }] }
    await assert.rejects(memoPng(root as unknown as HTMLElement, '', new AbortController().signal), /图片尚未准备好/)
  })

  it('cancels before measuring or serializing an abandoned preview', async () => {
    const job = new AbortController()
    job.abort()
    await assert.rejects(memoPng({} as HTMLElement, '', job.signal), { name: 'AbortError' })
  })
})
