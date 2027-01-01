import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { changeCode, changeImages, codeKey, codeSources, mediaImages } from '../src/media-edit.ts'

describe('batch image edits', () => {
  const a = '![甲](memo/photo.png)'
  const b = '![乙](memo/photo.png){width=53}'
  const c = '![丙](https://example.com/a(b).jpg)'
  const text = ['示例 `' + a + '`', '~~~', b, '~~~', '> ```', '> ' + a, '> ```', '正文' + a, b, c, '尾行'].join('\n')
  const images = mediaImages(text)
  it('protects code examples and maps the source selection after one edit', () => {
    assert.deepEqual(images.map(i => i.alt), ['甲', '乙', '丙'])
    const changed = changeImages(text, images.slice(0, 2), 300)!
    assert.equal(changed.value, text.replace('正文' + a + '\n' + b, '正文' + a + '{width=300}\n![乙](memo/photo.png){width=300}'))
    assert.equal(changed.position(1), 1)
    assert.equal(changed.position(images[1]!.start), images[1]!.start + '{width=300}'.length)
    assert.equal(changed.position(text.length), changed.value.length)
    assert.equal(changeImages(text, images, 0), null)
    assert.equal(changeImages(text, images, 4097), null)
    assert.equal(changeImages(text, images, undefined)?.value, text.replace(b + '\n' + c, '![乙](memo/photo.png)\n' + c))
  })
  it('replaces checked occurrences by offset and preserves each width and label', () => {
    const refs = new Map([[images[1]!.start, 'memo/new.webp']])
    assert.equal(changeImages(text, images, refs)?.value, text.replace(b + '\n' + c, '![乙](memo/new.webp){width=53}\n' + c))
    assert.equal(changeImages(text, images, new Map([[images[0]!.start, 'x)']])), null)
    assert.equal(changeImages(text, images, new Map()), null)
  })
})

describe('code editing', () => {
  const value = '前言\n  ``` js file.js \nconst i = 1\n ````` \n> ```js\n> a\n> ```\n$$x$$\n~~~py\n  value\n~~~\n后记'
  const items = codeSources(value)
  it('keeps surrounding prose, math, quoted blocks, spacing and info strings intact', () => {
    assert.deepEqual(items.map(b => b.language), ['js file.js', 'py'])
    const edit = changeCode(value, items[0]!, '```\n  ````\n', 'js file.js')!
    assert.equal(edit.value, value.replace('  ``` js file.js \nconst i = 1', '  ````` js file.js \n```\n  ````\n'))
    assert.equal(edit.value.slice(edit.caret, edit.caret + 3), '\n> ')
    assert.equal(codeSources(edit.value)[0]!.code, '```\n  ````\n')
    assert.equal(changeCode(value, items[0]!, '', 'a`b'), null)
  })
  it('preserves tilde fences, changes language and closes an unfinished block', () => {
    const edit = changeCode(value, items[1]!, '~~~\n  x', 'typescript')!
    assert.equal(edit.value, value.replace('~~~py\n  value\n~~~', '~~~~typescript\n~~~\n  x\n~~~~'))
    const open = '前言\n```js\nconst a = 1'
    assert.equal(changeCode(open, codeSources(open)[0]!, 'ok', '')?.value, '前言\n```\nok\n```')
  })
  it('indents source literally without renumbering and keeps leading whitespace on Enter', () => {
    const text = '3. abc\n4. def\nmore'
    const indent = codeKey(text, 0, 14, 'Tab', false)!
    assert.deepEqual(indent, { value: '  3. abc\n  4. def\nmore', caret: 2, selectionEnd: 18 })
    assert.deepEqual(codeKey(indent.value, 2, 18, 'Tab', true), { value: text, caret: 0, selectionEnd: 14 })
    assert.deepEqual(codeKey('  abc', 5, 5, 'Enter', false), { value: '  abc\n  ', caret: 8 })
    assert.deepEqual(codeKey('abc', 2, 2, 'Tab', false), { value: 'ab  c', caret: 4 })
    assert.equal(codeKey('abc', 2, 2, 'Tab', true), null)
  })
})
