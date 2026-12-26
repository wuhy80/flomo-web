import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { outlineItem, readOutline } from '@flomo/core'
import { outlineField, outlineLines, outlinePreview, readFolds } from '../src/outline-display.ts'

const a = '![图一](2026-12-25/abc.png)'
const b = '![图二](https://example.org/fs/2.jpg)'

describe('outline image positions', () => {
  it('maps selection, split and restore positions around consecutive pictures', () => {
    const source = '甲' + a + b + '乙'
    const view = outlineField(source)
    assert.equal(view.text, '甲▧▧乙')
    assert.deepEqual([0, 1, 2, 3, 4].map(view.toSource), [0, 1, a.length + 1, source.length - 1, source.length])
    for (let i = 0; i <= view.text.length; i++) assert.equal(view.toField(view.toSource(i)), i)
    assert.equal(view.toField(4), 1)
    assert.equal(view.toField(4, true), 2)
    assert.equal(view.update('甲▧乙', 1), '甲' + b + '乙')
    assert.equal(view.update('甲▧乙', 2), '甲' + a + '乙')
    assert.equal(view.update('甲▧新▧乙', 3), '甲' + a + '新' + b + '乙')
    assert.equal(view.update('甲替换乙', 3), '甲替换乙')
  })

  it('keeps literal symbols and the original refs when formatting a selection', () => {
    const source = '▧字' + a + '和' + b
    const view = outlineField(source)
    assert.equal(view.update('**▧字▧和▧**', 7), '**' + source + '**')
    assert.equal(view.update('字▧和▧', 0), source.slice(1))
    assert.equal(view.update('▧字和▧', 2), '▧字和' + b)
    assert.equal(outlineField('**' + source + '**').update(view.text, 5), source)
  })

  it('leaves code samples, invalid targets and block source untouched', () => {
    const source = '`' + a + '` ![说明](不是图片) ' + b
    assert.equal(outlineField(source).text, '`' + a + '` ![说明](不是图片) ▧')
    assert.equal(outlineField(source, true).text, source)
    assert.equal(outlineField('▧').update('▧示例', 3), '▧示例')
  })

  it('still recognizes an image after typing a tag or web address directly before it', () => {
    for (const prefix of ['#计划', 'https://example.org']) {
      const view = outlineField(prefix + a)
      assert.equal(view.text, prefix + '▧')
      assert.equal(outlinePreview(outlineItem(1, prefix + a)).label, prefix)
    }
  })

  it('renders formatted captions without image URLs or stray markup', () => {
    const row = outlineItem(1, '**复盘** #阅读 ==' + a + '==\n' + b)
    const { label, images, tokens } = outlinePreview(row)
    assert.equal(label, '复盘 #阅读')
    assert.deepEqual(images.map((image) => image.value), ['图一', '图二'])
    assert.deepEqual(tokens.map((token) => token.type), ['strong', 'text', 'tag'])
    assert.equal(outlinePreview(outlineItem(1, a)).label, '图片')
    assert.equal(outlinePreview({ ...row, kind: 'block' }).images.length, 0)
  })
})

describe('outline reader', () => {
  it('retains task line numbers across blanks, code blocks and soft breaks', () => {
    const content = '\n# 计划\n\n```\n- [ ] 代码\n```\n- 第一行  \n  第二行\n\n  - [ ] 真正的任务'
    const { rows, before } = readOutline(content)
    assert.deepEqual(outlineLines(rows, before.length), [1, 3, 6, 9])
    assert.equal(rows.at(-1)?.task, false)
  })

  it('only restores matching branches, mapping saved positions to current row ids', () => {
    const rows = [outlineItem(45, '第一项'), outlineItem(76, '新主题')]
    assert.deepEqual(readFolds(rows, [[0, '第一项'], [1, '旧主题'], [4, '已移除']]), new Set([45]))
  })
})
