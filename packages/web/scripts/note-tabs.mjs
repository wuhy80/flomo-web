/** Browser regression check. Supply the running local web app URL, as with startup.mjs. */
import assert from 'node:assert/strict'
import { openApp, fixture } from './harness.mjs'

const url = process.argv[2] ?? 'http://127.0.0.1:5278/'
const stamp = '2030-02-03T12:00:00Z'
const data = await fixture(0, [
  { id: 'alpha', content: '# 第一份笔记\n\n[[第二份笔记]]\n\n开始编写\n\n## 折叠示例\n\n隐藏的段落' },
  { id: 'beta', content: '# 第二份笔记\n\n分栏内容\n\n' + '用于检查阅读位置的段落。\n\n'.repeat(120) },
  { id: 'gamma', content: '# 第三份笔记\n\n排序与关闭' },
].map(note => ({ ...note, editorMode: 'markdown', createdAt: stamp, updatedAt: stamp, tags: [] })))
const app = await openApp(url + '#view=all', {
  data, width: 1380, height: 860,
  init: `(() => {
    const fixtureFetch = window.fetch
    window.fetch = async (input, init) => {
      if (init?.method === 'PUT') await window.__holdWrites
      return fixtureFetch(input, init)
    }
  })()`,
})
const { cdp, evaluate, waitFor } = app
const field = '.fl-reading-body .fl-memo-edit .fl-md-live textarea'
const side = '.fl-note-reference .fl-md-live textarea'
const input = 'input[aria-label="查找笔记"]'
const editor = 'document.querySelector("' + field + '")'
const other = 'document.querySelector("' + side + '")'
const tabOrder = '[...document.querySelectorAll(".fl-note-tab button:first-child")].map(el => el.innerText)'
const share = 'Number(document.querySelector(".fl-split-handle")?.getAttribute("aria-valuenow"))'
async function mouse(type, x, y, buttons) {
  await cdp.send('Input.dispatchMouseEvent', { type, x, y, buttons, button: 'left', clickCount: 1 })
}
async function point(selector, percent = 0.5) {
  return evaluate(`(() => {
    const node = document.querySelector(${JSON.stringify(selector)})
    node.scrollIntoView({ block: 'nearest' })
    const { x, y, width, height } = node.getBoundingClientRect()
    return [x + width * ${percent}, Math.min(y + height / 2, y + 16)]
  })()`)
}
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
  const disabled = direction => evaluate('document.querySelector(".fl-note-navigation [aria-label=' + direction + ']")?.disabled')
  assert(await disabled('后退'))
  assert(await disabled('前进'))
  await app.clickInMemo('第一份笔记', '编辑')
  await waitFor('!!' + editor, 'first editor')
  await evaluate(editor + '.setSelectionRange(12,12)')
  await app.typeInto(field, '草稿保留')
  await waitFor('!!document.querySelector(".fl-note-tab[data-active=true] [data-status=未提交草稿]")', 'unsent badge')
  await app.clickLabel('折叠章节 折叠示例')
  const folded = '!!document.querySelector(".fl-reading-body .fl-fold[aria-expanded=false]")'
  await waitFor(folded, 'collapsed subsection')
  await press('o', 79, 2)
  await choose('第二份笔记')
  await waitFor('!!document.querySelector(".fl-reading-body [data-memo-id=beta]")', 'second note')
  await evaluate('document.querySelector(".fl-root").scrollTop=660')
  await waitFor('document.querySelector(".fl-root").scrollTop === 660', 'scroll before switching')
  await app.clickLabel('后退')
  assert.equal(await evaluate(editor + '?.selectionStart'), 16)
  assert(await evaluate(editor + '?.value.includes("草稿保留")'))
  assert(await evaluate(folded), 'unrelated folds survive history navigation')
  assert(await disabled('后退'))
  assert.equal(await disabled('前进'), false)
  await evaluate(editor + '.dispatchEvent(new KeyboardEvent("keydown",{bubbles:true,key:"ArrowRight",ctrlKey:true,altKey:true,isComposing:true}))')
  assert(await evaluate('!!' + editor))
  await press('ArrowRight', 39, 3)
  await waitFor('document.querySelector(".fl-root").scrollTop === 660', 'forward restores reading position')
  await press('ArrowLeft', 37, 3)
  await waitFor(editor + '?.selectionStart === 16', 'history shortcut restores cursor')
  await app.clickLabel('前进')
  assert.equal(await evaluate('document.querySelector(".fl-root").scrollTop'), 660)
  await app.clickLabel('第一份笔记')
  assert.equal(await evaluate(editor + '?.selectionStart'), 16)
  assert(await evaluate(editor + '?.value.includes("草稿保留")'))
  await app.clickLabel('第二份笔记')
  assert.equal(await evaluate('document.querySelector(".fl-root").scrollTop'), 660)
  await app.clickLabel('第一份笔记')
  await app.clickLabel('最近访问')
  await choose('第二份笔记', true)
  await waitFor('document.querySelector(".fl-note-reference")?.innerText.includes("分栏内容")', 'split view')
  const [x, y] = await point('.fl-split-handle')
  await mouse('mousePressed', x, y, 1)
  await mouse('mouseMoved', x - 80, y, 1)
  await mouse('mouseReleased', x - 80, y, 0)
  await waitFor(share + ' < 58 && ' + share + ' > 32', 'resized split')
  const dragged = await evaluate(share)
  await evaluate('document.querySelector(".fl-split-handle").focus()')
  await press('ArrowRight', 39)
  assert.equal(await evaluate(share), dragged + 2)
  const [bx, by] = await point('.fl-note-reference .fl-memo-body p', 0.04)
  await mouse('mousePressed', bx, by, 1)
  await mouse('mouseReleased', bx, by, 0)
  await waitFor(other + ' && document.activeElement===' + other, 'click to edit secondary pane')
  await evaluate(other + '.setSelectionRange(12,12)')
  await app.typeInto(side, '另存分栏')
  await waitFor('document.querySelectorAll(".fl-note-tab [data-status=未提交草稿]").length === 2', 'independent edits')
  assert.equal(await evaluate(editor + '?.selectionStart'), 16)
  assert.equal(await evaluate(editor + '?.value.includes("另存分栏")'), false)
  await evaluate('window.__holdWrites = new Promise(resolve => { window.__continue = resolve }); true')
  await press('s', 83, 2)
  await waitFor('!!document.querySelector(".fl-note-tab[data-active=false] [data-status=待同步]")', 'secondary save pending sync')
  assert(await evaluate('!!document.querySelector(".fl-note-tab[data-active=true] [data-status=未提交草稿]")'))
  await evaluate('window.__continue()')
  await waitFor('!document.querySelector(".fl-note-tab [data-status=待同步]")', 'secondary save completed')
  await press('Escape', 27)
  await waitFor('!' + other + ' && !!' + editor, 'escape only closes the secondary editor')
  await app.clickLabel('切换到主栏')
  assert(await evaluate('document.querySelector(".fl-note-reference").innerText.includes("草稿保留")'))
  await app.clickLabel('后退')
  assert(await evaluate('document.querySelector(".fl-note-reference").dataset.memoId === "beta"'))
  assert.equal(await evaluate(editor + '?.selectionStart'), 16)
  await app.clickLabel('收起分栏')
  await press('o', 79, 2)
  await choose('第三份笔记')
  await waitFor('!!document.querySelector(".fl-reading-body [data-memo-id=gamma]")', 'third note')
  assert(await disabled('前进'), 'new branch prunes forward history')
  await app.clickLabel('标签菜单')
  await app.clickLabel('固定标签')
  assert.deepEqual(await evaluate(tabOrder), ['第三份笔记', '第一份笔记', '第二份笔记'])
  await evaluate('document.querySelector(".fl-note-tab button").focus()')
  await press('Delete', 46)
  assert.equal(await evaluate(tabOrder + '.length'), 3)
  const [x1, y1] = await point('.fl-note-tab:nth-child(2)', 0.25)
  const [x2, y2] = await point('.fl-note-tab:nth-child(3)', 0.78)
  await mouse('mouseMoved', x1, y1, 0)
  await mouse('mousePressed', x1, y1, 1)
  for (let step = 1; step <= 12; step++) {
    await mouse('mouseMoved', x1 + (x2 - x1) * step / 12, y2, 1)
  }
  await waitFor('!!document.querySelector(".fl-note-tab[data-drop=after]")', 'drag insertion marker')
  await mouse('mouseReleased', x2, y2, 0)
  await waitFor(tabOrder + '[1] === "第二份笔记"', 'drag tab to the right')
  assert.deepEqual(await evaluate(tabOrder), ['第三份笔记', '第二份笔记', '第一份笔记'])
  await evaluate('document.querySelector(".fl-note-tab:nth-child(2)").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }))')
  await app.clickLabel('关闭右侧标签')
  assert.deepEqual(await evaluate(tabOrder), ['第三份笔记', '第二份笔记'])
  assert(await evaluate('document.querySelector(".fl-note-navigation [aria-label=后退]").title.includes("第二份笔记")'))
  await app.clickLabel('标签菜单')
  await app.clickLabel('恢复最近关闭的标签')
  await waitFor(editor + '?.value.includes("草稿保留")', 'reopen a closed editor')
  await app.clickLabel('标签菜单')
  await app.clickLabel('关闭其他标签')
  assert.deepEqual(await evaluate(tabOrder), ['第三份笔记', '第一份笔记'])
  const before = await evaluate('performance.timeOrigin')
  await cdp.send('Page.reload')
  await waitFor('performance.timeOrigin !== ' + before + ' && !!document.querySelector(".fl-root")', 'reload')
  await app.unlock()
  await waitFor(editor + '?.value.includes("草稿保留")', 'draft restored in editor after reload')
  assert.deepEqual(await evaluate(tabOrder), ['第三份笔记', '第一份笔记'])
  assert(await evaluate('!!document.querySelector(".fl-note-tab button[aria-label^=取消固定标签]")'))
  await app.clickLabel('分栏阅读')
  await choose('第二份笔记')
  assert.equal(await evaluate(share), dragged + 2)
  await app.clickLabel('收起分栏')
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 810, deviceScaleFactor: 1, mobile: true })
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 })
  // iOS may provide touch events without a contextmenu event.
  await evaluate('document.querySelector(".fl-tab-strip").addEventListener("contextmenu", e => {e.preventDefault();e.stopPropagation()}, true)')
  const [tx, ty] = await point('.fl-note-tab button:first-child', 0.4)
  const touch = (type, x = tx) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y: ty }] })
  await touch('touchStart')
  await touch('touchMove', tx - 32)
  await new Promise(done => setTimeout(done, 580))
  await touch('touchEnd')
  assert.equal(await evaluate('!!document.querySelector(".fl-tab-menu")'), false)
  const [touchX] = await point('.fl-note-tab button:first-child', 0.4)
  await touch('touchStart', touchX)
  await waitFor('!!document.querySelector(".fl-tab-menu")', 'touch long press without contextmenu')
  await touch('touchEnd')
  await waitFor('document.querySelector(".fl-tab-menu small")?.innerText === "第三份笔记"', 'touch menu remains open on release')
  assert.equal(await evaluate('document.querySelector(".fl-note-tab[data-active=true] button").innerText'), '第一份笔记')
  await press('Escape', 27)
  await app.clickLabel('取消固定标签 第三份笔记')
  await app.clickLabel('关闭标签 第三份笔记')
  await app.clickLabel('第二份笔记')
  await app.clickLabel('后退')
  assert(await evaluate(editor + '?.value.includes("草稿保留")'))
  assert.equal(await disabled('前进'), false)
  await app.clickLabel('分栏阅读')
  await choose('第二份笔记')
  await waitFor('!!document.querySelector(".fl-note-reference")', 'mobile split')
  await app.clickLabel('编辑分栏笔记')
  await waitFor('!!' + other, 'mobile secondary editor')
  assert(await evaluate('document.querySelector(".fl-main").scrollWidth <= innerWidth'))
  assert(await evaluate('document.querySelector(".fl-note-reference").scrollWidth <= innerWidth'))
  await press('Escape', 27)
  await press('L', 76, 10)
  await waitFor('!!document.querySelector(".fl-gate input[type=password]")', 'lock')
  assert.equal(await evaluate('!!document.querySelector(".fl-note-tabs,.fl-note-reference")'), false)
  await app.unlock()
  await waitFor(editor + '?.value.includes("草稿保留")', 'draft restored after lock')
  assert(await disabled('后退'))
  assert(await disabled('前进'))
  await cdp.send('Page.navigate', { url: url + '?test=deep#memo=alpha' })
  await waitFor('!!document.querySelector(".fl-reading-body [data-wiki]")', 'deep link opens saved reader')
  await evaluate('document.querySelector(".fl-reading-body [data-wiki]").dispatchEvent(new MouseEvent("click",{bubbles:true,shiftKey:true}))')
  await waitFor('!!document.querySelector(".fl-note-reference")', 'Shift-click wiki link')
  await app.clickLabel('关闭标签 第二份笔记')
  await app.clickLabel('关闭标签 第一份笔记')
  assert.equal(await evaluate('document.querySelectorAll(".fl-note-tab").length'), 0)
  await press('o', 79, 2)
  await app.clickLabel('恢复最近关闭的标签')
  assert.deepEqual(await evaluate(tabOrder), ['第一份笔记'])
  console.log('Note navigation, quick switching, split view, folds and draft restoration passed.')
} finally {
  app.close()
}
