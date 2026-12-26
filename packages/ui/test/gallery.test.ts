import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { mapMemoImages, parseBlocks, parseLinks, parseTags, readOutline, tableRangeAt, writeOutline } from '@flomo/core'
import { editGallery, galleryGroups, hasGalleryGroup } from '../src/gallery-edit.ts'
import { createFormatTools } from '../src/format-tools.ts'
import { moveImage, resizeImage } from '../src/image-size.ts'
import { documentHits } from '../src/markdown-document.ts'
import { liveRows } from '../src/markdown-live.ts'

const a = '![鸟](a.png)'
const b = '![#标签](2026-01-01/b.jpg){width=180}'
const c = '![海](https://example.org/a_(b).png)'
const photos = [a, b, c].join('\n')
const open = '<!--flomo-gallery:2:8-->'
const close = '<!--/flomo-gallery-->'
const grouped = [open, photos, close].join('\n')

describe('explicit Markdown galleries', () => {
  it('leaves unmarked images vertical and rejects malformed, inline and fenced candidates', () => {
    assert.equal(parseBlocks(photos)[0]?.type, 'paragraph')
    for (const source of [a, a + ' ' + b, a + '\n\n' + b, '> ' + a + '\n> ' + b, a + '\n' + b + ' 文字',
      '```\n' + grouped + '\n```', '$$\n' + photos + '\n$$', '图片 | 方式\n--- | ---\n' + a + ' | ' + b,
      '`' + a + '`\n' + b, '- ' + a + '\n- ' + b]) {
      assert.equal(hasGalleryGroup(liveRows(source)), false, source)
      assert.deepEqual(galleryGroups(liveRows(source)), [], source)
    }
    for (const source of [grouped.replace(':2:', ':9:'), grouped.replace(close, ''), grouped.replace(b, '保留文字'),
      open + '\n' + a + '\n' + close, '~~~\n' + grouped + '\n~~~']) {
      assert.ok(!parseBlocks(source).some(block => block.type === 'gallery'), source)
      assert.equal(writeOutline(readOutline(source)), source)
    }
  })

  it('recognises an explicit gallery as one block with original image properties', () => {
    const source = '前言\n' + grouped + '\n- [ ] 继续 #正文'
    const blocks = parseBlocks(source)
    const g = blocks[1]
    assert.ok(g?.type === 'gallery')
    assert.deepEqual([g.columns, g.gap], [2, 8])
    assert.equal(g.images.length, 3)
    assert.equal(g.images[1]?.width, 180)
    assert.equal(g.images[2]?.url, 'https://example.org/a_(b).png')
    assert.deepEqual(liveRows(source).map(row => row.line), [0, 1, 6])
    assert.equal(writeOutline(readOutline(source)), source)
    assert.deepEqual(parseTags(source), ['正文'])
    assert.deepEqual(parseLinks(source), [])
    assert.equal(tableRangeAt(source, source.indexOf(b)), null)
    assert.ok(blocks[2]?.type === 'list')
    assert.equal(blocks[2].items[0]?.line, 6)
    assert.deepEqual(documentHits(source, 'gallery').map(hit => hit.editable), [false, false])
    const memo = { id: '123', content: source, createdAt: '', updatedAt: '', tags: [] }
    assert.equal(mapMemoImages(memo, ref => ref === 'a.png' ? 'd.png' : ref).content, source.replace('a.png', 'd.png'))
  })

  it('combines selected adjacent lines only, changes settings, and restores their exact source', () => {
    const source = '开头\n' + a + '\n  ' + b + '  \n' + c + '\n末尾'
    const rows = liveRows(source)
    assert.equal(hasGalleryGroup(rows), true)
    const candidate = galleryGroups(rows, source.indexOf(b), source.indexOf('末尾'))[0]!
    assert.equal(candidate.line, 2)
    assert.equal(candidate.images.length, 2)
    assert.equal(editGallery('变' + source, candidate, { columns: 2, gap: 8 }), null)
    const edit = editGallery(source, candidate, { columns: 2, gap: 8 })!
    assert.equal(edit.value, '开头\n' + a + '\n' + open + '\n  ' + b + '  \n' + c + '\n' + close + '\n末尾')
    assert.equal(edit.caret, edit.value.indexOf('末尾'))
    const next = editGallery(edit.value, galleryGroups(liveRows(edit.value))[0]!, { columns: 4, gap: 12 })!
    assert.equal(next.value, edit.value.replace(':2:8', ':4:12'))
    assert.equal(editGallery(next.value, galleryGroups(liveRows(next.value))[0]!)?.value, source)
  })

  it('keeps repeated references independent when moving, resizing or removing images', () => {
    const source = [a, grouped, a].join('\n')
    assert.equal(resizeImage(source, 1, 'a.png', '鸟', 96)?.value, source.replace(open + '\n' + a, open + '\n' + a + '{width=96}'))
    const fewer = resizeImage(source, 2, '2026-01-01/b.jpg', '#标签', 'remove')!
    assert.equal(fewer.value, source.replace(b + '\n', ''))
    assert.equal(fewer.position(source.length), fewer.value.length)
    assert.equal(moveImage(liveRows(fewer.value), 1, 1, 3)?.value, [a, a, a, c].join('\n'))
    const split = resizeImage(fewer.value, 1, 'a.png', '鸟', 'remove')!
    assert.equal(split.value, [a, c, a].join('\n'))
    assert.equal(split.position(fewer.value.indexOf(c) + 5), split.value.indexOf(c) + 5)
    assert.equal(split.position(fewer.value.length), split.value.length)
  })

  it('leaves gallery markers and image lines intact during bulk transforms', () => {
    const value = '甲\n' + grouped + '\n乙'
    const el = { value, selectionStart: 0, selectionEnd: value.length }
    createFormatTools(() => el as HTMLTextAreaElement, text => { el.value = text }).toggleList('ul')
    assert.equal(el.value, '- 甲\n' + grouped + '\n- 乙')
  })
})
