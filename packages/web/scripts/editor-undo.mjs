/** Regression check against a local build with a disposable encrypted vault. */
import assert from 'node:assert/strict'
import { openApp, fixture } from './harness.mjs'

const url = process.argv[2] ?? 'http://127.0.0.1:5278/'
const stamp = '2030-02-03T12:00:00Z'
const original = '# 第一份笔记\n\n开始编写'
const data = await fixture(0, [
  { id: 'alpha', content: original, editorMode: 'markdown' },
  { id: 'beta', content: '# 第二份笔记\n\n独立正文', editorMode: 'markdown' },
  { id: 'gamma', content: '- 大纲笔记\n- 第一节', editorMode: 'outline' },
].map(note => ({ ...note, createdAt: stamp, updatedAt: stamp, tags: [] })))
const app = await openApp(url + '#view=all', { data, width: 1380, height: 860 })
const { cdp, evaluate, waitFor } = app
const field = '.fl-memo-edit .fl-md-live textarea'
const el = 'document.querySelector("' + field + '")'
const rows = '[...document.querySelectorAll(".fl-memo-edit .fl-outline textarea[data-node]")]'

async function press(key, windowsVirtualKeyCode, modifiers = 0) {
  const code = key.length === 1 ? 'Key' + key.toUpperCase() : key
  for (const type of ['keyDown', 'keyUp']) {
    await cdp.send('Input.dispatchKeyEvent', { type, key, code, windowsVirtualKeyCode, modifiers })
  }
}
async function open(title) {
  await press('o', 79, 2)
  await app.typeInto('input[aria-label="查找笔记"]', title)
  await waitFor('document.querySelector(".fl-picker-item[aria-selected=true] button:enabled span")?.innerText === ' +
    JSON.stringify(title), title)
  await press('Enter', 13)
  await waitFor('!document.querySelector(".fl-note-picker")', 'close quick switcher')
  await app.clickInMemo(title, '编辑')
}
try {
  await app.unlock()
  await open('第一份笔记')
  await evaluate(el + '.setSelectionRange(9,11,"backward")')
  await app.typeInto(field, '继续')
  await open('第二份笔记')
  await evaluate(el + '.setSelectionRange(9,9)')
  await app.typeInto(field, '另一段')
  await app.clickLabel('第一份笔记')
  await waitFor(el + '?.value.endsWith("继续编写")', 'restored first draft')
  await evaluate(el + '.focus()')
  await press('z', 90, 2)
  assert.equal(await evaluate(el + '.value'), original)
  assert.deepEqual(await evaluate('[' + el + '.selectionStart,' + el + '.selectionEnd,' + el + '.selectionDirection]'), [9, 11, 'backward'])
  await app.clickLabel('第二份笔记')
  assert(await evaluate(el + '.value.endsWith("另一段独立正文")'))
  await app.clickLabel('第一份笔记')
  await evaluate(el + '.focus()')
  await press('Z', 90, 10)
  assert(await evaluate(el + '.value.endsWith("继续编写")'))
  await evaluate(el + '.setSelectionRange(9,11)')
  await press('b', 66, 2)
  assert(await evaluate(el + '.value.endsWith("**继续**编写")'))
  await app.clickLabel('第二份笔记')
  await app.clickLabel('第一份笔记')
  await app.clickLabel('撤销输入')
  assert(await evaluate(el + '.value.endsWith("继续编写")'))
  await app.clickLabel('重做输入')
  assert(await evaluate(el + '.value.endsWith("**继续**编写")'))

  await open('大纲笔记')
  await evaluate(rows + '.at(-1).focus()')
  await evaluate(rows + '.at(-1).setSelectionRange(3,3)')
  await press('Enter', 13)
  await waitFor(rows + '.length === 3', 'new outline node')
  await cdp.send('Input.insertText', { text: '第二节' })
  await app.clickLabel('第二份笔记')
  await app.clickLabel('大纲笔记')
  await waitFor(rows + '.at(-1)?.value === "第二节"', 'restored outline')
  await app.clickLabel('撤销')
  assert.equal(await evaluate(rows + '.at(-1).value'), '')
  await app.clickLabel('撤销')
  assert.equal(await evaluate(rows + '.length'), 2)
  await app.clickLabel('第二份笔记')
  await app.clickLabel('大纲笔记')
  await app.clickLabel('重做')
  await app.clickLabel('重做')
  assert.equal(await evaluate(rows + '.at(-1).value'), '第二节')
  await press('Enter', 13)
  assert.equal(await evaluate('new Set(' + rows + '.map(e=>e.dataset.node)).size'), 4)

  await app.clickLabel('设置')
  const automatic = '[...document.querySelectorAll(".fl-direct-setting")].find(el=>el.innerText.includes("自动保存"))?.querySelector("input")'
  await waitFor('!!' + automatic, 'autosave setting')
  await evaluate('if((' + automatic + ').checked) (' + automatic + ').click()')
  await app.clickLabel('全部')
  await app.clickLabel('第二份笔记')
  await waitFor('!!' + el, 'second note editor')
  await evaluate(el + '.focus()')
  await evaluate(el + '.setSelectionRange(9,9)')
  await cdp.send('Input.imeSetComposition', { text: 'ni', selectionStart: 2, selectionEnd: 2 })
  await cdp.send('Input.insertText', { text: '你' })
  await app.clickLabel('第一份笔记')
  await app.clickLabel('第二份笔记')
  await evaluate(el + '.dispatchEvent(new InputEvent("beforeinput", {inputType:"historyUndo",cancelable:true,bubbles:true}))')
  assert(await evaluate(el + '.value.endsWith("另一段独立正文")'))
  await evaluate(el + '.focus()')
  await press('y', 89, 2)
  assert(await evaluate(el + '.value.endsWith("你另一段独立正文")'))
  await press('L', 76, 10)
  await waitFor('!!document.querySelector(".fl-gate input[type=password]")', 'lock')
  await app.unlock()
  await waitFor(el + '?.value.endsWith("你另一段独立正文")', 'draft restored after unlocking')
  await evaluate(el + '.focus()')
  await press('z', 90, 2)
  assert(await evaluate(el + '.value.endsWith("你另一段独立正文")'), 'unlock starts a fresh undo timeline')
  console.log('Markdown and outline undo/redo across note tabs passed.')
} finally {
  app.close()
}
