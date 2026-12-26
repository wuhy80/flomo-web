import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { imageGroup, swipeStep } from '../src/lightbox.ts'

describe('note image navigation', () => {
  it('opens a repeated picture at its own position and keeps reading order', () => {
    const pictures = [
      { src: 'blob:one', alt: '第一张' },
      { src: 'https://example.org/image.png', currentSrc: '', alt: '远程图片' },
      { src: 'blob:one', alt: '第一张' },
    ]
    const origin = Object.assign(pictures[2]!, {
      closest: () => ({ querySelectorAll: (selector: string) => {
        assert.equal(selector, 'img.fl-zoomable')
        return pictures
      } }),
    })
    const group = imageGroup(origin as unknown as HTMLImageElement)
    assert.equal(group.index, 2)
    assert.deepEqual(group.items.map(p => p.src), ['blob:one', 'https://example.org/image.png', 'blob:one'])
    assert.equal(group.items[1]?.alt, '远程图片')
  })

  it('falls back to one image outside a known note container', () => {
    const image = { currentSrc: 'blob:display', src: 'blob:original', alt: '', closest: () => null }
    assert.deepEqual(imageGroup(image as unknown as HTMLImageElement), {
      index: 0, items: [{ src: 'blob:display', alt: '' }],
    })
  })

  it('only switches pictures for a deliberate horizontal swipe', () => {
    assert.equal(swipeStep(-105, 3), 1)
    assert.equal(swipeStep(90, -8), -1)
    assert.equal(swipeStep(-30, 0), 0)
    assert.equal(swipeStep(52, 62), 0)
    assert.equal(swipeStep(0, -300), 0)
  })
})
