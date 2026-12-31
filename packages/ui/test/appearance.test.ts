import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { applyAppearance, changeAppearance, DEFAULT_APPEARANCE, loadAppearance, resolvedTheme, saveAppearance }
  from '../src/appearance.ts'
import { focusBlock } from '../src/focus-block.ts'
import { liveRows } from '../src/markdown-live.ts'

const area = () => {
  const values = new Map<string, string>()
  return {
    values,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value) },
  }
}

describe('appearance preferences', () => {
  it('follows the system at 15px, 1.78 leading and the standard measure', () => {
    assert.deepEqual(loadAppearance(area()), DEFAULT_APPEARANCE)
    assert.deepEqual(DEFAULT_APPEARANCE, { theme: 'system', fontSize: 15, lineHeight: 1.78, lineWidth: 'standard' })
  })

  it('remembers every field it is given and reads it back', () => {
    const store = area()
    const custom = { theme: 'dark' as const, fontSize: 18, lineHeight: 2, lineWidth: 'wide' as const }
    assert.equal(saveAppearance(custom, store), true)
    assert.deepEqual(loadAppearance(store), custom)
  })

  it('drops values it does not offer, keeping the valid fields beside them', () => {
    const read = (raw: string) => loadAppearance({ getItem: () => raw, setItem() {} })
    assert.deepEqual(read('broken'), DEFAULT_APPEARANCE)
    assert.deepEqual(read('{"theme":"midnight"}'), DEFAULT_APPEARANCE)
    assert.deepEqual(read('{"theme":"dark","fontSize":99,"lineHeight":"2"}'), { ...DEFAULT_APPEARANCE, theme: 'dark' })
    assert.deepEqual(read('{"fontSize":17,"lineWidth":"narrow"}'), { ...DEFAULT_APPEARANCE, fontSize: 17 })
  })

  it('reports failed storage writes and still opens with usable defaults', () => {
    const blocked = () => { throw new Error('Storage blocked') }
    const denied = { getItem: blocked, setItem: blocked }
    assert.deepEqual(loadAppearance(denied), DEFAULT_APPEARANCE)
    assert.equal(saveAppearance(DEFAULT_APPEARANCE, denied), false)
    assert.equal(saveAppearance(DEFAULT_APPEARANCE, { getItem: () => null, setItem() {} }), false)
  })

  it('resolves the system preference only when asked to follow it', () => {
    assert.equal(resolvedTheme('system', true), 'dark')
    assert.equal(resolvedTheme('system', false), 'light')
    assert.equal(resolvedTheme('dark', false), 'dark')
    assert.equal(resolvedTheme('light', true), 'light')
  })
})

describe('applying the appearance to the page', () => {
  it('puts the theme on the document element and the metrics where everything inherits them', () => {
    const set: string[] = []
    const root = {
      dataset: {} as Record<string, string>,
      style: { setProperty: (_name: string, value: string) => { set.push(value) } },
    }
    const doc = { documentElement: root } as unknown as Document
    assert.equal(applyAppearance({ ...DEFAULT_APPEARANCE, theme: 'dark' }, doc), 'dark')
    assert.equal(root.dataset.flomoTheme, 'dark')
    assert.deepEqual(set, ['15px', '1.78', '690px'])
  })

  it('scales the measure with the type so a larger size keeps the same characters per line', () => {
    const set: string[] = []
    const root = { dataset: {}, style: { setProperty: (_name: string, value: string) => { set.push(value) } } }
    applyAppearance({ ...DEFAULT_APPEARANCE, fontSize: 18 }, { documentElement: root } as unknown as Document)
    assert.equal(set[2], '828px')
    applyAppearance({ ...DEFAULT_APPEARANCE, lineWidth: 'wide' }, { documentElement: root } as unknown as Document)
    assert.equal(set[5], 'none')
  })

  it('is safe where there is no document, as in a test or a worker', () => {
    assert.equal(applyAppearance(DEFAULT_APPEARANCE, undefined), 'light')
  })

  it('announces a change to whoever is listening', () => {
    assert.equal(typeof changeAppearance, 'function')
  })
})

/**
 * The note the focus checks run on, and the row the editor builds for it.
 *
 * Rows come from the real `liveRows`, never a hand-made stand-in: the first
 * version of these tests used one row per line, passed, and the browser showed
 * list items staying dim — because the editor gives a fenced block one row
 * holding three lines, and gives a list item's continuation line an indent of
 * zero. A test model that differs from the real one proves nothing.
 */
const NOTE = [
  '# 一周的工作台',              // 0
  '',                            // 1
  '写作不该先选模式。',            // 2
  '这一页一边写，一边就是版式。',   // 3
  '',                            // 4
  '## 今天要做什么',              // 5
  '',                            // 6
  '- [ ] 发周报',                 // 7
  '  补充一句',                   // 8
  '  - 子任务',                   // 9
  '- [x] 整理结论',               // 10
  '',                            // 11
  '## 会议结论',                  // 12
  '',                            // 13
  '```js',                       // 14 – one row, three lines
  'const a = 1',
  '```',                         // 17
  '',                            // 18
  '> 引用的一行',                 // 19 – one row, two lines
  '> 引用的两行',
  '',                            // 21
  '最后一段。',                   // 22
  '还差一句。',                   // 23
].join('\n')

describe('the block focus mode keeps lit', () => {
  const doc = liveRows(NOTE)
  /** The row index whose source starts with `text`, by its first line. */
  const at = (text: string) => {
    const index = doc.findIndex((row) => row.source.startsWith(text))
    assert.ok(index >= 0, `no row starts with ${JSON.stringify(text)}`)
    return index
  }
  const litFrom = (text: string) => focusBlock(doc, at(text)).map((i) => doc[i]!.source.split('\n')[0])

  it('is built on the real row model: a fence is one row, a list continuation an indent of zero', () => {
    assert.equal(doc.filter((row) => row.source.startsWith('```')).length, 1)
    assert.equal(doc[at('```js')]!.source.split('\n').length, 3)
    assert.equal(doc[at('  补充一句')]!.indent, 0)
    assert.equal(doc[at('  - 子任务')]!.indent, 2)
  })

  it('lights the paragraph the caret is in, across its lines, from either line', () => {
    assert.deepEqual(litFrom('写作不该'), ['写作不该先选模式。', '这一页一边写，一边就是版式。'])
    assert.deepEqual(litFrom('这一页一边'), ['写作不该先选模式。', '这一页一边写，一边就是版式。'])
    assert.deepEqual(litFrom('还差一句'), ['最后一段。', '还差一句。'])
  })

  it('lights a whole section from its heading, down to the next heading of its level', () => {
    assert.deepEqual(litFrom('## 今天要做什么'), ['## 今天要做什么', '', '- [ ] 发周报', '  补充一句', '  - 子任务', '- [x] 整理结论', ''])
    assert.equal(focusBlock(doc, at('# 一周')).length, doc.length)
  })

  it('lights a list item with the lines under it, but not its siblings', () => {
    assert.deepEqual(litFrom('- [ ] 发周报'), ['- [ ] 发周报', '  补充一句', '  - 子任务'])
    assert.deepEqual(litFrom('  补充一句'), ['- [ ] 发周报', '  补充一句', '  - 子任务'])
    // The nested item is a unit of its own when the caret is on it.
    assert.deepEqual(litFrom('  - 子任务'), ['  - 子任务'])
    assert.deepEqual(litFrom('- [x] 整理结论'), ['- [x] 整理结论'])
  })

  it('lights a fenced block or a quote whole, being one row', () => {
    assert.deepEqual(focusBlock(doc, at('```js')), [at('```js')])
    assert.deepEqual(focusBlock(doc, at('> 引用的一行')), [at('> 引用的一行')])
    // And neither is a paragraph the lines around it may join.
    assert.deepEqual(litFrom('最后一段。'), ['最后一段。', '还差一句。'])
  })

  it('leaves a blank row, an index past the end and an empty document alone', () => {
    assert.deepEqual(focusBlock(doc, 1), [1])
    assert.deepEqual(focusBlock(doc, 99), [])
    assert.deepEqual(focusBlock(doc, -1), [])
    assert.deepEqual(focusBlock(liveRows(''), 0), [0])
    assert.deepEqual(focusBlock([], 0), [])
  })
})
