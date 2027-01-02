/** Browser regression check. Supply the running local web app URL, as with startup.mjs. */
import assert from 'node:assert/strict'
import { openApp, fixture } from './harness.mjs'

const url = process.argv[2] ?? 'http://127.0.0.1:5278/'
const stamp = '2030-02-03T12:00:00Z'
const data = await fixture(0, [
  { id: 'alpha', content: '# 第一份笔记\n\n[[第二份笔记]]\n\n开始编写' },
  { id: 'beta', content: '# 第二份笔记\n\n分栏内容\n\n' + '用于检查阅读位置的段落。\n\n'.repeat(120) },
].map(note => ({ ...note, editorMode: 'markdown', createdAt: stamp, updatedAt: stamp, tags: [] })))
const app = await openApp(url + '#view=all', { data, width: 1380, height: 860 })
const { cdp, evaluate, waitFor } = app
const field = '.fl-memo-edit .fl-md-live textarea'
const input = 'input[aria-label="查找笔记"]'
const editor = 'document.querySelector("' + field + '")'
async function press(key, windowsVirtualKeyCode, modifiers = 0) {
  const code = key.length === 1 ? 'Key' + key.toUpperCase() : key
  for (const type of ['keyDown', 'keyUp']) {
    await cdp.send('Input.dispatchKeyEvent', { type, key, code, windowsVirtualKeyCode, modifiers })
  }
}
async function choose(title, split = false) {
  await waitFor('document.activeElement?.getAttribute("aria-label")==="查找笔记"', 'focus in quick switcher')
  await app.typeInto(input, title)
  await waitFor('document.querySelector(".fl-picker-item[aria-selected=true] button:enabled span")?.innerText === ' +
    JSON.stringify(title), 'selected result ' + title)
  await press('Enter', 13, split ? 2 : 0)
  await waitFor('!document.querySelector(".fl-note-picker")', 'picker dismissed')
}
try {
  await app.unlock()
  await app.clickLabel('设置')
  const automatic = '[...document.querySelectorAll(".fl-direct-setting")].find(el=>el.innerText.includes("自动保存"))?.querySelector("input")'
  await waitFor('!!' + automatic, 'autosave setting')
  await evaluate('if((' + automatic + ').checked) (' + automatic + ').click()')
  await app.clickLabel('全部')
  await press('o', 79, 2)
  await choose('第一份笔记')
  await waitFor('!!document.querySelector(".fl-reading-body [data-memo-id=alpha]")', 'first note')
  await app.clickInMemo('第一份笔记', '编辑')
  await waitFor('!!' + editor, 'first editor')
  await evaluate(editor + '.setSelectionRange(12,12)')
  await app.typeInto(field, '草稿保留')
  await press('o', 79, 2)
  await choose('第二份笔记')
  await waitFor('!!document.querySelector(".fl-reading-body [data-memo-id=beta]")', 'second note')
  await evaluate('document.querySelector(".fl-root").scrollTop=660')
  await waitFor('document.querySelector(".fl-root").scrollTop === 660', 'scroll before switching')
  await app.clickLabel('第一份笔记')
  assert.equal(await evaluate(editor + '?.selectionStart'), 16)
  assert(await evaluate(editor + '?.value.includes("草稿保留")'))
  await app.clickLabel('第二份笔记')
  assert.equal(await evaluate('document.querySelector(".fl-root").scrollTop'), 660)
  await app.clickLabel('第一份笔记')
  await app.clickLabel('最近访问')
  await choose('第二份笔记', true)
  await waitFor('document.querySelector(".fl-note-reference")?.innerText.includes("分栏内容")', 'split view')
  await app.clickLabel('切换到主栏')
  assert(await evaluate('document.querySelector(".fl-note-reference").innerText.includes("草稿保留")'))
  await app.clickLabel('切换到主栏')
  await app.clickLabel('收起分栏')
  const before = await evaluate('performance.timeOrigin')
  await cdp.send('Page.reload')
  await waitFor('performance.timeOrigin !== ' + before + ' && !!document.querySelector(".fl-root")', 'reload')
  await app.unlock()
  await waitFor(editor + '?.value.includes("草稿保留")', 'draft restored in editor after reload')
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 810, deviceScaleFactor: 1, mobile: true })
  await app.clickLabel('分栏阅读')
  await choose('第二份笔记')
  await waitFor('!!document.querySelector(".fl-note-reference")', 'mobile split')
  assert(await evaluate('document.querySelector(".fl-main").scrollWidth <= innerWidth'))
  await press('L', 76, 10)
  await waitFor('!!document.querySelector(".fl-gate input[type=password]")', 'lock')
  assert.equal(await evaluate('!!document.querySelector(".fl-note-tabs,.fl-note-reference")'), false)
  await app.unlock()
  await waitFor(editor + '?.value.includes("草稿保留")', 'draft restored after lock')
  await cdp.send('Page.navigate', { url: url + '?test=deep#memo=alpha' })
  await waitFor('!!document.querySelector(".fl-reading-body [data-wiki]")', 'deep link opens saved reader')
  await evaluate('document.querySelector(".fl-reading-body [data-wiki]").dispatchEvent(new MouseEvent("click",{bubbles:true,shiftKey:true}))')
  await waitFor('!!document.querySelector(".fl-note-reference")', 'Shift-click wiki link')
  await app.clickLabel('关闭标签 第二份笔记')
  await app.clickLabel('关闭标签 第一份笔记')
  assert.equal(await evaluate('document.querySelectorAll(".fl-note-tab").length'), 0)
  console.log('Note tabs, quick switching, split view and draft restoration passed.')
} finally {
  app.close()
}
