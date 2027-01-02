/** Local encrypted fixture. Keep live search, source search and editable
 * source coordinates in sync, even across folds and virtualized runs. */
import assert from 'node:assert/strict'
import { fixture, openApp } from './harness.mjs'

const url = process.argv[2] ?? 'http://127.0.0.1:5278/'
const stamp = '2030-02-03T12:00:00Z'
const content = [
  '# 原位查找', '', '复习 **课题**，再写一遍课题。', '[[项目|项目]]', '',
  '## 折叠章节', '折叠内容', '## 正文', '',
  ...Array.from({ length: 750 }, (_, i) => '第' + i + '行文字'),
  '远处的课题', '', '~~~text', '课题', '~~~',
].join('\n')
const data = await fixture(0, [{ id: 'find', content, editorMode: 'markdown', tags: [], createdAt: stamp, updatedAt: stamp }])
const app = await openApp(url + '#view=focus%3Afind', { data, width: 1280, height: 960 })
const { cdp, evaluate, waitFor } = app
const field = 'document.querySelector(".fl-memo-edit textarea")'
const input = '.fl-memo-edit input[aria-label=查找本篇]'
const panel = 'document.querySelector(".fl-memo-edit .fl-md-live")'
const active = '[...CSS.highlights.get("flomo-md-current") ?? []][0]'
const other = 'CSS.highlights.get("flomo-md-matches")'
const key = async (key, code, modifiers = 0) => {
  for (const type of ['keyDown', 'keyUp']) {
    await cdp.send('Input.dispatchKeyEvent', { type, key, code: key === 'f' ? 'KeyF' : key, windowsVirtualKeyCode: code, modifiers })
  }
}
try {
  await app.unlock()
  await waitFor('!!document.querySelector("[data-memo-id=find]")', 'focus')
  await app.clickInMemo('原位查找', '编辑')
  await app.clickLabel('折叠章节 折叠章节')
  await evaluate(field + '.focus({preventScroll:true})')
  await key('f', 70, 2)
  await app.replaceText(input, '课题')
  await waitFor(active + '?.startContainer.parentElement.tagName === "STRONG"', 'strong text highlighted')
  assert.equal(await evaluate(panel + '.querySelector("h1")?.textContent'), '原位查找')
  assert.ok(await evaluate(other + '?.size >= 1'))
  assert.equal(await evaluate('document.querySelector(".fl-md-find [role=status]").innerText'), '1 / 4')
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 420, height: 900, deviceScaleFactor: 1, mobile: true })
  await waitFor('innerWidth === 420 && document.documentElement.scrollWidth === 420', 'mobile layout')
  await waitFor(active + '?.toString() === "课题"', 'mobile highlight')
  if (process.env.FLOMO_FIND_SCREENSHOT) await app.screenshot(process.env.FLOMO_FIND_SCREENSHOT)
  await key('Enter', 13)
  await waitFor(active + '?.startContainer.textContent.includes("再写")', 'same line, second hit')
  await key('Enter', 13)
  await waitFor(active + '?.startContainer.textContent.includes("远处")', 'distant hit mounted')
  await waitFor('(() => {const hit=' + active + '?.getBoundingClientRect(), box=' + panel +
    '.getBoundingClientRect();return hit && hit.top>=box.top && hit.bottom<=box.bottom})()', 'distant hit in view')
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 960, deviceScaleFactor: 1, mobile: false })
  await key('Enter', 13)
  await waitFor(active + '?.startContainer.parentElement.closest("code") !== null && ' + active + '?.toString() === "课题"', 'code highlighted')
  await app.replaceText(input, '项目')
  await waitFor('!!document.querySelector(".fl-md-live [data-find-row=current]")', 'hidden target falls back to row')
  await key('Enter', 13)
  await waitFor(active + '?.toString() === "项目"', 'visible alias')
  await app.replaceText(input, '折叠内容')
  await waitFor(active + '?.toString() === "折叠内容"', 'temporary disclosure')
  await app.replaceText(input, '第703行')
  await waitFor(active + '?.toString() === "第703行"', 'virtual paragraph')
  await key('Enter', 13, 2)
  const start = content.indexOf('第703行')
  await waitFor(field + '.selectionStart === ' + start + ' && ' + field + '.selectionEnd === ' + (start + 5), 'exact selection')
  assert.equal(await evaluate('CSS.highlights.has("flomo-md-current")'), false)
  assert.equal(await evaluate('document.querySelector(".fl-fold[aria-expanded=false]")?.ariaLabel'), '展开章节 折叠章节')
  await key('f', 70, 2)
  await app.clickLabel('仅选区')
  await app.clickLabel('正则表达式')
  await app.replaceText(input, '第[0-9]+行')
  await waitFor(active + '?.toString() === "第703行" && document.querySelector(".fl-md-find [role=status]").innerText === "1 / 1"', 'regex in selection')
  await app.clickLabel('正则表达式')
  await evaluate(field + '.focus({preventScroll:true}); ' + field + '.setSelectionRange(0,0)')
  await key('f', 70, 2)
  await waitFor('document.activeElement.matches(".fl-md-find input[type=search]")', 'reopen Find')
  await app.replaceText(input, '课题')
  await app.clickLabel('替换')
  await app.replaceText('.fl-memo-edit input[aria-label=替换为]', '议题')
  await app.clickLabel('全部替换')
  await app.clickLabel('确认替换 3 处')
  const expected = content.replaceAll('课题', '议题').replace('~~~text\n议题', '~~~text\n课题')
  assert.equal(await evaluate(field + '.value'), expected)
  assert.equal(await evaluate('!!' + panel), true)
  await key('f', 70, 2)
  await app.replaceText(input, '议题')
  await key('h', 72, 2)
  await app.replaceText('.fl-memo-edit input[aria-label=替换为]', '题')
  await app.clickLabel('替换此处')
  await waitFor(active + '?.startContainer.textContent.includes("再写")', 'single replace advances to next visible match')
  assert.equal(await evaluate(field + '.value'), expected.replace('议题', '题'))
  await app.clickLabel('关闭查找')
  await app.clickLabel('源码')
  await evaluate(field + '.focus()')
  await key('f', 70, 2)
  await app.replaceText(input, '议题')
  const marks = 'document.querySelectorAll(".fl-memo-edit [data-find-highlights] mark")'
  await waitFor(marks + '.length === 2', 'source search mirror')
  await evaluate('window.firstMark = ' + marks + '[0]; true')
  await app.clickLabel('区分大小写')
  assert.equal(await evaluate('window.firstMark === ' + marks + '[0]'), true)
  await app.clickLabel('关闭查找')
  assert.equal(await evaluate(marks + '.length'), 0)
  console.log('In-place and source search, hidden aliases, code protection, folds, virtual rows, selection and replace passed')
} finally { app.close() }
