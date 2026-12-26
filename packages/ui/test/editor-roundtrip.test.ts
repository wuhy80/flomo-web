import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { FlomoVault, MemoryCacheArea } from '@flomo/core'
import { MemoryStore } from '@flomo/core/testing'
import { diaryContent, EditorDrafts } from '../src/editor-drafts.ts'
import { changeBlock, documentHits, sectionEnd, tableCell, updateRows } from '../src/markdown-document.ts'
import { liveRows } from '../src/markdown-live.ts'
import { continueListOnEnter, createFormatTools, indentLines } from '../src/format-tools.ts'
import { pasteLink } from '../src/clipboard.ts'
import { resizeImage } from '../src/image-size.ts'

describe('safe writing operations', () => {
  it('moves the whole nested branch, retaining checks and unrelated manual numbers', () => {
    const doc = '1. 甲\n2. [x] 乙\n  - 子项\n    - 孙项\n3. 丙\n9. 自定'
    const p = doc.indexOf('乙') + 1
    const edit = indentLines(doc, p, p, false)!
    assert.equal(edit.value, '1. 甲\n  1. [x] 乙\n    - 子项\n      - 孙项\n2. 丙\n9. 自定')
    assert.equal(edit.value[edit.caret - 1], '乙')
    assert.equal(indentLines(edit.value, edit.caret, edit.caret, true)?.value, doc)
  })
  it('moves a selected run, continuing an existing sublist and leaving the rest in order', () => {
    const doc = '8. 父\n  1. 子\n9. 甲\n10. 乙\n11. 丙'
    const next = indentLines(doc, doc.indexOf('9.'), doc.indexOf('乙') + 1, false)!
    assert.equal(next.value, '8. 父\n  1. 子\n  2. 甲\n  3. 乙\n9. 丙')
    assert.equal(next.value[next.selectionEnd! - 1], '乙')
  })
  it('applies and removes bold per selected line, skipping code and retaining list syntax', () => {
    const original = '# 标题\n- [ ] 文字\n\n```\n示例\n```\n> 引用'
    const el = { value: original, selectionStart: 0, selectionEnd: original.length }
    const tools = createFormatTools(() => el as HTMLTextAreaElement, (text, start, end) => {
      el.value = text; el.selectionStart = start; el.selectionEnd = end ?? start
    })
    tools.wrapSelection('**', '**')
    assert.equal(el.value, '# **标题**\n- [ ] **文字**\n\n```\n示例\n```\n> **引用**')
    const bold = el.value
    tools.wrapSelection('*', '*')
    assert.ok(el.value.includes('**_标题_**'))
    tools.wrapSelection('*', '*')
    assert.equal(el.value, bold)
    tools.wrapSelection('**', '**')
    assert.equal(el.value, original)
  })
  it('continues a quotation and leaves it on an empty line', () => {
    assert.equal(continueListOnEnter('> 甲', 3)?.value, '> 甲\n> ')
    assert.equal(continueListOnEnter('> 甲\n> ', 6)?.value, '> 甲\n')
  })
  it('wraps only selected prose with an http(s) link', () => {
    const el = { value: '读书', selectionStart: 0, selectionEnd: 2 } as HTMLTextAreaElement
    assert.equal(pasteLink(el, 'https://example.com/a(b)')?.value, '[读书](https://example.com/a%28b%29)')
    assert.equal(pasteLink(el, '普通句子'), null)
    assert.equal(pasteLink(el, 'file:///tmp/note'), null)
  })
  it('edits one image without affecting duplicate attachments', () => {
    const pic = '![图](abc.png){width=250}'
    const original = pic + ' ' + pic
    assert.equal(resizeImage(original, 1, 'abc.png', '图', { alt: '散步' })?.value, pic + ' ![散步](abc.png){width=250}')
    assert.equal(resizeImage(original, 0, 'abc.png', '图', { url: 'b.png' })?.value, '![图](b.png){width=250} ' + pic)
    assert.equal(resizeImage(original, 1, 'abc.png', '图', 'remove')?.value, pic + ' ')
  })
})

describe('long Markdown notes', () => {
  it('changes a single cell without reformatting the table or dropping extra columns', () => {
    const source = '|主题| 时间  |\n|:---|---:|\n| 散步 | 5 |注|\n|读书|'
    assert.equal(tableCell(source, 0, 0)?.replace('活动'), source.replace('主题', '活动'))
    assert.equal(tableCell(source, 1, 1)?.replace('6|7'), source.replace('5', '6｜7'))
    assert.equal(tableCell(source, 2, 1)?.replace('20'), source + ' 20 |')
    assert.equal(tableCell(source, 2, 1)?.replace(''), source)
    assert.equal(tableCell(source, 3, 0), null)
  })
  it('includes nested headings, blank lines and full code blocks when moving a chapter', () => {
    const text = '# 第一节\n内容\n## 例子\n```md\n# 假标题\n```\n\n# 第二节\n结尾'
    const rows = liveRows(text)
    assert.equal(sectionEnd(rows, 0), 5)
    assert.equal(changeBlock(rows, 0, 2, 'move'), null)
    assert.equal(changeBlock(rows, 0, 0, 'delete')?.value, '# 第二节\n结尾')
    assert.equal(changeBlock(rows, 0, rows.length, 'move')?.value, '# 第二节\n结尾\n' + text.split('\n# 第二节')[0])
    assert.equal(changeBlock(rows, 1, 1, 'copy')?.value, text.replace('内容', '内容\n内容'))
  })
  it('searches protected spans but will not batch replace them', () => {
    const value = '计划\n`计划`\n[[计划]]\n[计划](https://example.org/计划)\n```\n计划\n```\n计划'
    assert.deepEqual(documentHits(value, '计划').map(h => h.editable), [true, false, false, false, false, false, true])
    assert.equal(documentHits('#日记/2026/12/26', '2026')[0]?.editable, false)
    assert.deepEqual(documentHits(value, ''), [])
  })
  it('incremental editing agrees with a full parse across edits and block changes', () => {
    let value = '章节正文\n'.repeat(115) + '最后一行'
    let rows = liveRows(value)
    for (const insert of ['甲乙', '多一行\n', '```\n', '# 题目', '\n```\n', '表格 | 内容']) {
      const pos = 200
      const text = value.slice(0, pos) + insert + value.slice(pos)
      rows = updateRows(text, { value, rows }, pos + insert.length)
      assert.deepEqual(rows, liveRows(text))
      value = text
    }
  })
})

describe('local version history', () => {
  it('compares the saved day tag even if the draft omits it or has an unfinished fence', () => {
    const day = '日记/2026/12/25'
    const saved = diaryContent('散步', day)
    assert.equal(saved, '散步\n#' + day)
    assert.equal(diaryContent(saved, day), saved)
    assert.equal(diaryContent('```js\n示例', day), '#' + day + '\n```js\n示例')
  })
  it('is encrypted, coalesced, bounded, isolated per note and clearable after reopening', async () => {
    const { vault } = await FlomoVault.create(new MemoryStore(), 'pw', 1000)
    const area = new MemoryCacheArea()
    const drafts = new EditorDrafts(area, 'example')
    await drafts.load(vault, [])
    await drafts.rememberVersion('one', '历史版本', true, 1000)
    await drafts.rememberVersion('one', '一分钟内', true, 1200)
    await drafts.rememberVersion('one', '一分钟后', true, 62000)
    for (let i = 0; i < 18; i++) await drafts.rememberVersion('two', String(i))
    assert.ok(area.keys().every(key => !area.getItem(key)!.includes('历史版本')))
    await drafts.load(vault, [])
    assert.deepEqual(drafts.history('one').map(r => r.text), ['一分钟后', '历史版本'])
    assert.equal(drafts.history('two').length, 15)
    await drafts.forgetHistory('one')
    await drafts.load(vault, [])
    assert.equal(drafts.history('one').length, 0)
    assert.equal(drafts.history('two')[0]?.text, '17')
    assert.deepEqual(drafts.diaryDays(), [])
  })
})
