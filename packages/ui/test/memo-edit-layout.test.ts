import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { loadMemoEditLayout, saveMemoEditLayout } from '../src/memo-edit-layout.ts'

describe('memo edit height preferences', () => {
  it('defaults to 25 lines of content and 3 lines of space and remembers zero space', () => {
    const values = new Map<string, string>()
    const area = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => { values.set(key, value) },
    }
    assert.deepEqual(loadMemoEditLayout(area), { maxLines: 25, extraLines: 3 })
    const custom = { maxLines: 40, extraLines: 0 }
    assert.equal(saveMemoEditLayout(custom, area), true)
    assert.deepEqual(loadMemoEditLayout(area), custom)
  })

  it('ignores malformed values without discarding valid fields', () => {
    const read = (raw: string) => loadMemoEditLayout({ getItem: () => raw, setItem() {} })
    assert.deepEqual(read('broken'), { maxLines: 25, extraLines: 3 })
    assert.deepEqual(read('{"maxLines":0,"extraLines":4}'), { maxLines: 25, extraLines: 4 })
    assert.deepEqual(read('{"maxLines":30,"extraLines":1.5}'), { maxLines: 30, extraLines: 3 })
    assert.deepEqual(read('{"maxLines":"25","extraLines":9999}'), { maxLines: 25, extraLines: 3 })
  })

  it('reports failed storage writes and still opens with usable defaults', () => {
    const blocked = () => { throw new Error('Storage blocked') }
    const layout = { maxLines: 25, extraLines: 3 }
    const denied = { getItem: blocked, setItem: blocked }
    assert.deepEqual(loadMemoEditLayout(denied), layout)
    assert.equal(saveMemoEditLayout(layout, denied), false)
    assert.equal(saveMemoEditLayout(layout, { getItem: () => null, setItem() {} }), false)
  })
})
