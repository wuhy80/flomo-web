import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { FlomoVault, MemoryCacheArea, readOutline, writeOutline, branchMarkdown, outlineText } from '@flomo/core'
import { MemoryStore } from '@flomo/core/testing'
import { diaryContent, EditorDrafts } from '../src/editor-drafts.ts'
import { changeBlock, documentHits, sectionEnd, shiftSection, tableCell, updateDocument } from '../src/markdown-document.ts'
import { pairEdit, sheetRows } from '../src/smart-edit.ts'
import { liveRows } from '../src/markdown-live.ts'
import { continueListOnEnter, createFormatTools, indentLines } from '../src/format-tools.ts'
import { pasteLink } from '../src/clipboard.ts'
import { moveImage, resizeImage } from '../src/image-size.ts'

describe('safe writing operations', () => {
  it('pairs selected text, skips a closing mark, and preserves code and apostrophes', () => {
    assert.deepEqual(pairEdit('读书', 0, 2, '《'), { value: '《读书》', caret: 1, selectionEnd: 3 })
    assert.deepEqual(pairEdit('()', 1, 1, ')'), { value: '()', caret: 2 })
    assert.deepEqual(pairEdit('【】', 1, 1, 'Backspace'), { value: '', caret: 0 })
    assert.equal(pairEdit("don", 3, 3, "'"), null)
    assert.equal(pairEdit('```js\n', 6, 6, '('), null)
    let value = '', caret = 0
    for (const key of '```') {
      const edit = pairEdit(value, caret, caret, key)!
      value = edit.value
      caret = edit.caret
    }
    assert.equal(value, '```')
    assert.equal(caret, 3)
  })
  it('reads quoted spreadsheet cells, empty fields, and rejects irregular text', () => {
    assert.deepEqual(sheetRows('主题\t进度\t备注\r\n"甲\t乙"\t\t"两行\n""引号"""\r\n'),
      [['主题', '进度', '备注'], ['甲\t乙', '', '两行\n"引号"']])
    assert.equal(sheetRows('甲\t乙\n丙'), null)
    assert.equal(sheetRows('甲\t"乙'), null)
    assert.equal(sheetRows('普通文字'), null)
  })
  it('keeps annotations separate from multiline titles, including copied branches and empty titles', () => {
    const original = '- 读书\n  - [x] 摘录  \n    第二行'
    const doc = readOutline(original)
    const annotation = { color: 'mint', note: '带 --> 和 % 的备注\n#标签 🌿' }
    doc.rows[1]!.annotation = annotation
    const saved = writeOutline(doc)
    assert.ok(outlineText(saved, true).includes('〔绿色〕'))
    assert.ok(outlineText(saved).includes('带 --> 和 % 的备注'))
    assert.ok(!outlineText(saved).includes('flomo-node'))
    assert.deepEqual(readOutline(saved), doc)
    assert.equal(readOutline(branchMarkdown(doc.rows.slice(1))).rows[0]?.annotation?.note, annotation.note)
    doc.rows[1]!.text = ''
    const empty = writeOutline(doc)
    assert.equal(writeOutline(readOutline(empty)), empty)
    assert.deepEqual(readOutline(empty).rows[1]?.annotation, annotation)
    assert.equal(readOutline('- 保留 <!--flomo-node:mint:%GG-->').rows[0]?.text, '保留 <!--flomo-node:mint:%GG-->')
  })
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
    assert.equal(moveImage(liveRows(original + '\n下一行'), 0, 1, 2)?.value, pic + ' \n下一行\n' + pic)
    assert.equal(moveImage(liveRows('开头\n' + pic + '\n结尾'), 1, 0, 0)?.value, pic + '\n开头\n结尾')
    assert.equal(moveImage(liveRows('```\n' + pic + '\n```'), 0, 0, 1), null)
    assert.equal(resizeImage(original, 1, 'abc.png', '图', { alt: '散步' })?.value, pic + ' ![散步](abc.png){width=250}')
    assert.equal(resizeImage(original, 0, 'abc.png', '图', { url: 'b.png' })?.value, '![图](b.png){width=250} ' + pic)
    assert.equal(resizeImage(original, 1, 'abc.png', '图', 'remove')?.value, pic + ' ')
  })
})

describe('long Markdown notes', () => {
  it('keeps tilde and long fences intact during editing, search and image updates', () => {
    const pic = '![图](abc.png)'
    const code = '  ~~~md\n- 示例\n' + pic + '\n  ~~~\n````\n```\n示例\n```\n````'
    const value = '开头\n' + code + '\n示例'
    const rows = liveRows(value)
    assert.equal(rows.length, 4)
    assert.equal(rows.slice(1, 3).map(r => r.source).join('\n'), code)
    assert.deepEqual(documentHits(value, '示例').map(h => h.editable), [false, false, true])
    assert.equal(continueListOnEnter(value, value.indexOf('示例') + 2), null)
    assert.equal(resizeImage(value + '\n' + pic, 0, 'abc.png', '图', 180)?.value, value + '\n' + pic + '{width=180}')
    const el = { value, selectionStart: 0, selectionEnd: value.length }
    createFormatTools(() => el as HTMLTextAreaElement, text => { el.value = text }).wrapSelection('**', '**')
    assert.equal(el.value, '**开头**\n' + code + '\n**示例**')
  })

  it('edits one cell after a wikilink and inline code without splitting their pipes', () => {
    const text = '|主题|值|\n|---|---|\n|[[计划|进度]]|`a|b`|详情|'
    assert.equal(tableCell(text, 1, 0)?.text, '[[计划|进度]]')
    assert.equal(tableCell(text, 1, 1)?.text, '`a|b`')
    assert.equal(tableCell(text, 1, 2)?.replace('已读'), text.replace('详情', '已读'))
  })

  it('raises and lowers a whole section without crossing siblings, fences or heading limits', () => {
    const doc = '## 甲\n内容\n### 子项\n```md\n# 示例\n```\n## 乙'
    const up = shiftSection(liveRows(doc), 0, -1)!
    assert.equal(up.value, '# 甲\n内容\n## 子项\n```md\n# 示例\n```\n## 乙')
    assert.equal(shiftSection(liveRows(up.value), 0, -1), null)
    assert.equal(shiftSection(liveRows(doc), 0, 1)?.value, doc.replace('### 子项', '#### 子项').replace('## 甲', '### 甲'))
    assert.equal(shiftSection(liveRows('## 甲\n###### 子项'), 0, 1), null)
  })
  it('changes a single cell without reformatting the table or dropping extra columns', () => {
    const source = '|主题| 时间  |\n|:---|---:|\n| 散步 | 5 |注|\n|读书|'
    assert.equal(tableCell(source, 0, 0)?.replace('活动'), source.replace('主题', '活动'))
    assert.equal(tableCell(source, 1, 1)?.replace('6|7'), source.replace('5', '6\\|7'))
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
    assert.equal(documentHits('[文档](https://example.org/a_(b)/计划)', '计划')[0]?.editable, false)
    assert.deepEqual(documentHits(value, ''), [])
  })
  it('incremental editing agrees with a full parse across edits and block changes', () => {
    let value = '章节正文\n'.repeat(115) + '最后一行'
    let doc = updateDocument(value)
    for (const insert of ['甲乙', '多一行\n', '```\n', '# 题目', '\n```\n', '表格 | 内容']) {
      const pos = 200
      const text = value.slice(0, pos) + insert + value.slice(pos)
      doc = updateDocument(text, doc, pos + insert.length)
      assert.deepEqual(doc.rows, liveRows(text))
      assert.deepEqual(doc, updateDocument(text))
      value = text
    }
  })
  it('retains heading labels and shifts later offsets when typing before another chapter', () => {
    const value = '## **开头**\n' + '普通段落\n'.repeat(250) + '## 收尾\n末尾'
    const doc = updateDocument(value)
    const at = value.indexOf('段落', 450)
    const next = updateDocument(value.slice(0, at) + '测试' + value.slice(at), doc, at + 2)
    assert.deepEqual(next, updateDocument(next.value))
    assert.equal(next.headings[0], doc.headings[0])
    assert.equal(next.headings[1]?.start, value.indexOf('## 收尾') + 2)
    assert.equal(next.prose, doc.prose)
    assert.equal(updateDocument(next.value, next), next)
    const marked = updateDocument(next.value.replace('测试', '**重点**'), next, at + 6)
    assert.deepEqual(marked, updateDocument(marked.value))
    assert.notEqual(marked.prose, next.prose)
    assert.deepEqual(updateDocument(value, marked, at), doc)
  })
  it('never groups rich blocks or Markdown marks with plain prose', () => {
    const value = '普通段落\n\n## 标题\n- 任务\n3. 序号\n> 引用\n~~~\n代码\n~~~\n[[引用]]\n![图](x)\n表 | 头\n--- | ---\n1 | 2\n末尾'
    const doc = updateDocument(value)
    assert.deepEqual(doc.rows.filter((_, i) => doc.prose[i]).map(r => r.source), ['普通段落', '', '末尾'])
  })
})

describe('local version history', () => {
  it('merges concurrent history writes without resurrecting cleared versions or replacing another tab’s draft', async () => {
    const { vault } = await FlomoVault.create(new MemoryStore(), 'pw', 1000)
    const area = new MemoryCacheArea()
    const a = new EditorDrafts(area, 'tabs'), b = new EditorDrafts(area, 'tabs')
    await Promise.all([a.load(vault, []), b.load(vault, [])])
    await Promise.all([a.rememberVersion('a', '甲'), b.rememberVersion('b', '乙'), a.rememberVersion('a', '丙')])
    await b.refreshHistory()
    assert.deepEqual(b.history('a').map(r => r.text), ['丙', '甲'])
    assert.deepEqual(b.historyUsage(), { used: 9, limit: 600000 })
    await b.forgetHistory('a')
    await a.rememberVersion('b', '丁')
    assert.equal(await b.rememberVersion('b', '甲'.repeat(200001)), false)
    assert.match(b.historyWarning, /600 KB/)
    assert.equal(await a.put('capture', { value: '先保存', base: '' }), true)
    assert.equal(await b.put('capture', { value: '另一页', base: '' }), false)
    assert.match(b.tabNotice, /其他标签页/)
    b.discard('capture')
    await a.load(vault, [])
    assert.equal(a.get('capture')?.value, '先保存')
    assert.deepEqual(a.history('a'), [])
    assert.deepEqual(a.history('b').map(r => r.text), ['丁', '乙'])
  })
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

describe('encrypted recycle bin', () => {
  it('hides records until restored, preserving id, pin, date, image references and editor mode', async () => {
    const store = new MemoryStore()
    const { vault } = await FlomoVault.create(store, 'pw', 1000)
    const memo = vault.pin(vault.add('- 要保留的节点 #示例', ['picture.png'], 'outline').id, true)
    assert.equal(vault.purge(memo.id), false)
    assert.equal(vault.trash(memo.id), true)
    assert.equal(vault.trash(memo.id), false)
    assert.throws(() => vault.edit(memo.id, '不允许覆盖'))
    await vault.flush()
    const reopened = await FlomoVault.open(store, 'pw')
    assert.equal(await reopened.loadAll(), 0)
    assert.deepEqual(reopened.all(), [])
    assert.equal(reopened.trashed()[0]?.id, memo.id)
    assert.ok(reopened.restore(memo.id))
    assert.equal(reopened.purge(memo.id), false)
    await reopened.flush()
    assert.equal(await vault.loadAll(), 1)
    assert.deepEqual(vault.all(), [memo])
  })
  it('expires at 30 days and cleans up only deleted records on the next write', async () => {
    const { vault } = await FlomoVault.create(new MemoryStore(), 'pw', 1000)
    const now = Date.now(), cutoff = now - 30 * 86400000
    const live = vault.add('保留'), expired = vault.add('已过期'), deleted = vault.add('已删除')
    vault.trash(expired.id, cutoff)
    vault.trash(deleted.id, now)
    assert.equal(vault.trashed(now - 1).length, 2)
    assert.equal(vault.trashed(now).length, 1)
    assert.equal(vault.restore(expired.id, now), false)
    assert.ok(vault.purge(deleted.id))
    await vault.flush()
    await vault.loadAll()
    assert.deepEqual(vault.trashed(cutoff), [])
    assert.deepEqual(vault.all(), [live])
  })
})
