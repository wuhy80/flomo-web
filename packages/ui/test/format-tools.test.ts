/**
 * Unit tests for the shared format-tool transforms.
 *
 * The textarea is faked as a plain object — the transforms only read
 * `value`/`selectionStart`/`selectionEnd` and hand the next value plus caret to
 * `commit`, so the interesting logic (wrap toggling, list toggling, template
 * insertion) runs without a DOM.
 *
 * @module flomo-ui/test/format-tools
 */

import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
  continueListOnEnter,
  createFormatTools,
  flipTaskLine,
  indentLines,
  moveLines,
  trimMemo,
} from '../src/format-tools.ts'

/** A fake textarea plus the commits the tools produced. */
function fakeTextarea(initial: string, selectionStart = 0, selectionEnd = selectionStart) {
  const commits: Array<{ next: string; caret: number }> = []
  const el = {
    value: initial,
    selectionStart,
    selectionEnd,
  }
  const tools = createFormatTools(
    () => el as unknown as HTMLTextAreaElement,
    (next, caret, end = caret) => {
      commits.push({ next, caret })
      el.value = next
      el.selectionStart = caret
      el.selectionEnd = end
    },
  )
  return { el, commits, tools }
}

describe('format tools', () => {
  it('adds and removes italic inside bold without removing the bold pair', () => {
    const { tools, el } = fakeTextarea('**重点**', 2, 4)
    tools.wrapSelection('*', '*')
    assert.equal(el.value, '**_重点_**')
    tools.wrapSelection('*', '*')
    assert.equal(el.value, '**重点**')
    assert.deepEqual([el.selectionStart, el.selectionEnd], [2, 4])
  })

  it('wrapSelection keeps the text selected so a second shortcut removes the format', () => {
    const { el, commits, tools } = fakeTextarea('把Deploy做对比', 1, 7)
    tools.wrapSelection('**', '**')
    assert.equal(commits.length, 1)
    assert.equal(commits[0]?.next, '把**Deploy**做对比')
    assert.equal(commits[0]?.caret, 3)
    assert.equal(el.selectionEnd, 9)
    assert.equal(el.value, '把**Deploy**做对比')
    tools.wrapSelection('**', '**')
    assert.equal(el.value, '把Deploy做对比')
    assert.deepEqual([el.selectionStart, el.selectionEnd], [1, 7])
  })

  it('wrapSelection strips markers sitting outside the selection', () => {
    const { commits, tools } = fakeTextarea('把**Deploy**做对比', 3, 9)
    tools.wrapSelection('**', '**')
    assert.equal(commits[0]?.next, '把Deploy做对比')
    assert.equal(commits[0]?.caret, 1)
  })

  it('wrapSelection strips markers selected together with the word', () => {
    const { commits, tools } = fakeTextarea('把**Deploy**做对比', 1, 11)
    tools.wrapSelection('**', '**')
    assert.equal(commits[0]?.next, '把Deploy做对比')
  })

  it('wrapSelection with no selection inserts the pair around the caret', () => {
    const { commits, tools } = fakeTextarea('abc', 2)
    tools.wrapSelection('==', '==')
    assert.equal(commits[0]?.next, 'ab====c')
    assert.equal(commits[0]?.caret, 4)
  })

  it('underline uses its own markup', () => {
    const { commits, tools } = fakeTextarea('重点', 0, 2)
    tools.wrapSelection('<u>', '</u>')
    assert.equal(commits[0]?.next, '<u>重点</u>')
  })

  it('toggleList adds a bullet to every selected line', () => {
    const { commits, tools } = fakeTextarea('一行\n二行', 0, 20)
    tools.toggleList('ul')
    assert.equal(commits[0]?.next, '- 一行\n- 二行')
  })

  it('starts each kind on a blank line and parks the caret ready to type', () => {
    const prefix = '#日记/2026/12/25\n'
    for (const [kind, marker] of [['ul', '- '], ['ol', '1. '], ['task', '- [ ] ']] as const) {
      const { commits, tools } = fakeTextarea(prefix, prefix.length)
      tools.toggleList(kind)
      assert.deepEqual(commits[0], { next: prefix + marker, caret: prefix.length + marker.length })
    }
  })

  it('replaces list styles at any depth, excluding a selection ending at column zero', () => {
    const { el, tools } = fakeTextarea('    1. 子项\n正文', 0, 10)
    tools.toggleList('task')
    assert.equal(el.value, '    - [ ] 子项\n正文')
    tools.toggleList('ul')
    assert.equal(el.value, '    - 子项\n正文')
    tools.toggleList('ul')
    assert.equal(el.value, '    子项\n正文')
  })

  it('numbers nonblank lines only and preserves blank separators', () => {
    const { el, tools } = fakeTextarea('甲\n\n乙', 0, 4)
    tools.toggleList('ol')
    assert.equal(el.value, '1. 甲\n\n2. 乙')
  })

  it('toggleList strips when every line already carries the marker', () => {
    const { commits, tools } = fakeTextarea('- 一行\n- 二行', 0, 20)
    tools.toggleList('ul')
    assert.equal(commits[0]?.next, '一行\n二行')
  })

  it('toggleList numbers the selection', () => {
    const { commits, tools } = fakeTextarea('甲\n乙', 0, 20)
    tools.toggleList('ol')
    assert.equal(commits[0]?.next, '1. 甲\n2. 乙')
  })

  it('toggleList converts a task in place under a bullet', () => {
    const { commits, tools } = fakeTextarea('- 已经是列表', 0, 20)
    tools.toggleList('task')
    assert.equal(commits[0]?.next, '- [ ] 已经是列表')
  })

  it('insertTemplate replaces the selection and parks the caret', () => {
    const { commits, tools } = fakeTextarea('前后', 1, 1)
    tools.insertTemplate('| 列一 | 列二 |\n| --- | --- |\n|  |  |', 4)
    assert.equal(commits[0]?.next, '前| 列一 | 列二 |\n| --- | --- |\n|  |  |后')
    assert.equal(commits[0]?.caret, 5)
  })

  it('insertTagStart inserts a hash and moves the caret past it', () => {
    const { commits, tools } = fakeTextarea('前后', 1)
    tools.insertTagStart()
    assert.equal(commits[0]?.next, '前#后')
    assert.equal(commits[0]?.caret, 2)
  })
})

describe('continueListOnEnter', () => {
  it('hands a bullet marker to the next line', () => {
    const next = continueListOnEnter('- 已办', 4)
    assert.equal(next?.value, '- 已办\n- ')
    assert.equal(next?.caret, 7)
  })

  it('keeps the asterisk the author chose', () => {
    const next = continueListOnEnter('* 甲', 3)
    assert.equal(next?.value, '* 甲\n* ')
    assert.equal(next?.caret, 6)
  })

  it('increments an ordered marker and keeps its delimiter', () => {
    assert.equal(continueListOnEnter('3. 丙', 4)?.value, '3. 丙\n4. ')
    assert.equal(continueListOnEnter('2) 丁', 4)?.value, '2) 丁\n3) ')
  })

  it('restarts a task box unticked', () => {
    const next = continueListOnEnter('- [x] 完成', 8)
    assert.equal(next?.value, '- [x] 完成\n- [ ] ')
    assert.equal(next?.caret, 15)
  })

  it('continues a nested numbered item at its own indent', () => {
    const doc = '* 顶层\n  1. 子项'
    const next = continueListOnEnter(doc, doc.length)
    assert.equal(next?.value, '* 顶层\n  1. 子项\n  2. ')
    assert.equal(next?.caret, doc.length + 6)
  })

  it('splits the line when the caret sits mid-item', () => {
    const next = continueListOnEnter('- 前缀后缀', 4)
    assert.equal(next?.value, '- 前缀\n- 后缀')
    assert.equal(next?.caret, 7)
  })

  it('makes room in a numbered list without changing children, checkboxes or deliberate gaps', () => {
    const tail = '\n2) [x] 写报告\n  1. 细节\n3) 确认\n8) 跳号'
    assert.deepEqual(continueListOnEnter('1) 开会' + tail, 5), {
      value: '1) 开会\n2) \n3) [x] 写报告\n  1. 细节\n4) 确认\n8) 跳号',
      caret: 9,
    })
    assert.equal(continueListOnEnter('1. 甲乙\n2. 丙\n\n3. 丁', 4)?.value, '1. 甲\n2. 乙\n3. 丙\n\n3. 丁')
  })

  it('retires a spent bullet instead of stacking one', () => {
    const doc = '- 一行\n- '
    const next = continueListOnEnter(doc, doc.length)
    assert.equal(next?.value, '- 一行\n')
    assert.equal(next?.caret, 5)
  })

  it('retires a spent task box the same way', () => {
    const next = continueListOnEnter('- [ ] ', 6)
    assert.equal(next?.value, '')
    assert.equal(next?.caret, 0)
  })

  it('returns from an empty sub-item to the next parent, then exits', () => {
    const body = '3) 父项\n  - [x] 子项\n'
    const doc = body + '  - [ ] \n后文'
    const next = continueListOnEnter(doc, body.length + 8)
    assert.deepEqual(next, { value: body + '4) \n后文', caret: body.length + 3 })
    assert.deepEqual(continueListOnEnter(next.value, next.caret), {
      value: body + '\n后文', caret: body.length,
    })
  })

  it('leaves horizontal rules and the inside of a task marker alone', () => {
    assert.equal(continueListOnEnter('- - -', 5), null)
    assert.equal(continueListOnEnter('- [x] 已办', 2), null)
  })

  it('leaves prose lines alone', () => {
    assert.equal(continueListOnEnter('普通文字', 4), null)
  })

  it('leaves lines inside a fence alone', () => {
    const doc = '```\n- 假装列表\n```'
    const caret = doc.indexOf('- ') + 2
    assert.equal(continueListOnEnter(doc, caret), null)
  })
})

describe('Tab and Shift+Tab', () => {
  it('indents a single line at its start without moving the caret relative to the text', () => {
    const doc = '开头\n- 甲乙\n结尾'
    const edit = indentLines(doc, 6, 6, false)
    assert.deepEqual(edit, { value: '开头\n  - 甲乙\n结尾', caret: 8, selectionEnd: 8 })
    assert.deepEqual(indentLines(edit.value, 8, 8, true), { value: doc, caret: 6, selectionEnd: 6 })
    assert.equal(indentLines(doc, 6, 6, true), null)
  })

  it('keeps a multiline selection for repeated keys without touching the following line', () => {
    const doc = '- 甲\n- 乙\n- 丙'
    const first = indentLines(doc, 0, 8, false)
    assert.deepEqual(first, { value: '  - 甲\n  - 乙\n- 丙', caret: 2, selectionEnd: 12 })
    const second = indentLines(first.value, first.caret, first.selectionEnd, false)
    assert.deepEqual(second, { value: '    - 甲\n    - 乙\n- 丙', caret: 4, selectionEnd: 16 })
    assert.deepEqual(indentLines(second.value, second.caret, second.selectionEnd, true), first)
  })

  it('handles a blank first line, tabs, and selections starting within indentation', () => {
    assert.deepEqual(indentLines('\n尾', 0, 0, false), { value: '  \n尾', caret: 2, selectionEnd: 2 })
    assert.deepEqual(indentLines('  甲\n\t乙', 1, 6, true), { value: '甲\n乙', caret: 0, selectionEnd: 3 })
  })

  it('starts a numbered sublist at one and resumes the parent number on outdent', () => {
    const doc = '8. 父项\n9. '
    const nested = indentLines(doc, doc.length, doc.length, false)
    assert.deepEqual(nested, { value: '8. 父项\n  1. ', caret: doc.length + 2 })
    assert.deepEqual(indentLines(nested.value, nested.caret, nested.caret, true), {
      value: doc, caret: doc.length,
    })
  })

  it('keeps following siblings consecutive when moving a new item in and out', () => {
    const doc = '1. 甲\n2. \n3. 乙'
    const nested = indentLines(doc, 8, 8, false)
    assert.deepEqual(nested, { value: '1. 甲\n  1. \n2. 乙', caret: 10 })
    assert.deepEqual(continueListOnEnter(nested.value, 10), { value: doc, caret: 8 })
  })

  it('only indents the text inside a fence, leaving the apparent numbering alone', () => {
    const doc = '```\n2. '
    assert.equal(indentLines(doc, doc.length, doc.length, false)?.value, '```\n  2. ')
  })
})

describe('moveLines', () => {
  it('moves a selected run, excluding a selection ending at column zero', () => {
    assert.deepEqual(moveLines('甲\n乙\n丙\n丁', 2, 6, -1), { value: '乙\n丙\n甲\n丁', caret: 0, selectionEnd: 4 })
    assert.deepEqual(moveLines('甲\n乙\n丙\n丁', 2, 6, 1), { value: '甲\n丁\n乙\n丙', caret: 4, selectionEnd: 7 })
    assert.equal(moveLines('甲\n乙', 0, 0, -1), null)
    assert.equal(moveLines('甲\n乙', 3, 3, 1), null)
  })

  it('moves whole list subtrees and keeps consecutive numbers and the caret', () => {
    const a = '9. 甲\n  - [x] 子项\n10. 乙\n  - 子项二'
    const b = '9. 乙\n  - 子项二\n10. 甲\n  - [x] 子项'
    const next = moveLines(a, 4, 4, 1)
    assert.deepEqual(next, { value: b, caret: b.indexOf('甲') + 1, selectionEnd: b.indexOf('甲') + 1 })
    assert.deepEqual(moveLines(b, next.caret, next.caret, -1), { value: a, caret: 4, selectionEnd: 4 })
    assert.equal(moveLines(a, a.indexOf('子'), a.indexOf('子'), -1), null)
  })
})

describe('trimMemo', () => {
  it('preserves indentation and the last empty marker on save', () => {
    assert.equal(trimMemo('\n  - 父项\n    - '), '  - 父项\n    - ')
    assert.equal(trimMemo('\n  正文  \n'), '  正文')
    assert.equal(trimMemo(' \n  '), '')
  })
})

describe('flipTaskLine', () => {
  it('ticks an unchecked box, leaving the marker and text whole', () => {
    assert.equal(flipTaskLine('- [ ] 买菜'), '- [x] 买菜')
  })

  it('unticks a checked box', () => {
    assert.equal(flipTaskLine('- [x] 买菜'), '- [ ] 买菜')
  })

  it('keeps the asterisk, the indent and the ordered marker', () => {
    assert.equal(flipTaskLine('* [ ] 甲'), '* [x] 甲')
    assert.equal(flipTaskLine('  1. [x] 子任务'), '  1. [ ] 子任务')
  })

  it('accepts a capital tick and writes a lowercase one', () => {
    assert.equal(flipTaskLine('- [X] 大写'), '- [ ] 大写')
  })

  it('returns null for a line without a task box', () => {
    assert.equal(flipTaskLine('- 普通条目'), null)
    assert.equal(flipTaskLine('正文'), null)
  })

  it('never stacks a second box on a line that already has one', () => {
    // The regression that shipped once: a two-argument replace callback read
    // the marker prefix as the tick, producing `- [ ][x]`.
    const once = flipTaskLine('- [ ] 买菜')
    assert.equal(once, '- [x] 买菜')
    assert.equal(flipTaskLine(once ?? ''), '- [ ] 买菜')
  })
})
