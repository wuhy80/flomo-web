import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { characterCount, minutesForCount, needsOutline, outlineOf, readingMinutes, sectionAt } from '../src/outline.ts'

it('counts insertions and deletions exactly, falling back on replacements or stale carets', () => {
  const text = '开头\n' + '正文 甲\t乙\n'.repeat(1000) + '末尾'
  const previous = { text, count: 4004 }
  for (const [at, remove, insert, caret] of [
    [0, 0, '  甲', 3], [100, 0, '测 试\n📝', 106], [500, 12, '', 500],
    [2000, 1, ' ', 2001], [50, 3, ' 段 ', 50], [text.length, 0, ' 尾', 0],
    [0, 10, '三\n字', 3], [50, 30, '', 5000],
  ] as const) {
    const value = text.slice(0, at) + insert + text.slice(at + remove)
    const count = characterCount(value, previous, caret)
    assert.equal(count, value.replace(/\s/g, '').length)
    assert.equal(minutesForCount(count), readingMinutes(value))
  }
})

it('tracks the source line independently of repeated titles and heading depths', () => {
  const headings = outlineOf('引言\n## 说明\n正文\n### 说明\n# 总结')
  assert.deepEqual([0, 1, 2, 3, 4, 999].map(line => sectionAt(headings, line)), [-1, 0, 0, 1, 2, 2])
  assert.equal(sectionAt([], 2), -1)
})

const NOTE = [
  '# 一天的安排',
  '',
  '## 上午',
  '写一点东西。',
  '',
  '```md',
  '## 代码里的标题',
  '```',
  '',
  '> ## 引用里的标题',
  '',
  '## 下午 **重点** #计划',
  '',
  '### 收尾 ##',
  '',
  '$$',
  '# 公式里的标题',
  '$$',
  '',
  '    # 缩进代码里的标题',
  '',
  '###### 最深的一级',
  '####### 七个井号不是标题',
].join('\n')

describe('outline of a note', () => {
  it('lists the headings the note renders, each on the line it is written on', () => {
    assert.deepEqual(outlineOf(NOTE), [
      { title: '一天的安排', level: 1, line: 0 },
      { title: '上午', level: 2, line: 2 },
      { title: '下午 重点 #计划', level: 2, line: 11 },
      { title: '收尾', level: 3, line: 13 },
      { title: '最深的一级', level: 6, line: 21 },
    ])
  })

  it('labels a heading the way the page does, so an entry finds its element', () => {
    // MarkdownBody labels each heading with headingLabel(block.text) as
    // data-heading; the outline is to ask for exactly that.
    assert.deepEqual(outlineOf('## **加粗** 和 `代码`').map(h => h.title), ['加粗 和 代码'])
    assert.deepEqual(outlineOf('## 重复\n\n## 重复').map(h => h.title), ['重复', '重复'])
  })

  it('reads no heading into a code sample, a quote or a formula', () => {
    const sample = ['```', '# 一', '```', '> # 二', '$$', '# 三', '$$', '    # 四'].join('\n')
    assert.deepEqual(outlineOf(sample), [])
  })

  it('is empty for a note without headings', () => {
    assert.deepEqual(outlineOf(''), [])
    assert.deepEqual(outlineOf('一段话。\n\n另一段。'), [])
  })
})

describe('whether a note is worth an outline', () => {
  it('takes two headings: one is a title, two make a structure', () => {
    assert.equal(needsOutline([]), false)
    assert.equal(needsOutline(outlineOf('# 只有一个')), false)
    assert.equal(needsOutline(outlineOf('## 一\n\n## 二')), true)
  })
})

describe('reading time', () => {
  it('is about four hundred characters a minute, never less than one', () => {
    assert.equal(readingMinutes('短'), 1)
    assert.equal(readingMinutes('字'.repeat(200)), 1)
    assert.equal(readingMinutes('字'.repeat(1200)), 3)
  })

  it('does not count the whitespace between the characters', () => {
    assert.equal(readingMinutes('字\n\n'.repeat(400)), 1)
  })
})
