import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { defaultTools, directTools, menuPosition, menuWidth, toolbarOrder } from '../src/toolbar.ts'

describe('responsive editor toolbar', () => {
  it('preserves the preferred order while dropping stale, duplicate and unsupported ids', () => {
    const order = toolbarOrder(['table', 'unknown', 'task', 'table', 4, null, 'constructor'])
    assert.deepEqual(order.slice(0, 3), ['table', 'task', 'format'])
    assert.deepEqual(new Set(order), new Set(defaultTools))
    assert.equal(order.length, defaultTools.length)
    assert.deepEqual(toolbarOrder(null), defaultTools)
  })

  it('fits a narrow desktop panel without splitting the row', () => {
    assert.equal(directTools(288, 12, 26), 9)
    assert.equal(directTools(348, 12, 26), 12)
  })

  it('balances the overflow menu when seven tools need a second row', () => {
    assert.equal(menuWidth(304, 7, 44), 192)
    assert.equal(menuWidth(374, 5, 44), 238)
    assert.equal(menuWidth(304, 5, 36), 198)
  })

  it('keeps room for a 44px overflow button without hiding the last tool when they all fit', () => {
    for (const width of [44, 230, 278, 290, 310, 322, 332, 355, 390, 540, 550, 600]) {
      const direct = directTools(width, 12)
      const controls = direct + Number(direct < 12)
      assert.ok(controls * 46 - 2 <= width)
    }
    assert.equal(directTools(322, 12), 6)
    assert.equal(directTools(550, 12), 12)
    assert.equal(directTools(1, 12), 0)
  })

  it('places Aa above a keyboard dock inside a shifted visual viewport', () => {
    const bounds = { left: 16, top: 150, width: 360, height: 290 }
    const menu = { width: 238, height: 54 }
    const pos = menuPosition({ left: 26, right: 70, top: 385, bottom: 429 }, menu, bounds)
    assert.equal(pos.left, 24)
    assert.equal(pos.top + menu.height, 377)
    assert.ok(pos.maxHeight >= menu.height)
    const lowered = menuPosition({ left: 322, right: 366, top: 157, bottom: 201 }, menu, bounds)
    assert.equal(lowered.left + menu.width, 368)
    assert.equal(lowered.top, 209)
  })

  it('caps a tall overflow panel to the available space on the larger side', () => {
    const pos = menuPosition({ left: 90, right: 134, top: 128, bottom: 172 },
      { width: 238, height: 350 }, { left: 0, top: 0, width: 320, height: 206 })
    assert.deepEqual(pos, { left: 8, top: 8, maxHeight: 112 })
  })
})
