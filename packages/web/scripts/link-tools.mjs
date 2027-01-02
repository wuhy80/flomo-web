/** Optional argument is the URL of a running local build. Uses only a mock vault. */
import assert from 'node:assert/strict'
import { openApp, fixture } from './harness.mjs'

const url = process.argv[2] ?? 'http://127.0.0.1:5278/'
const stamp = '2030-02-03T12:00:00Z'
const data = await fixture(0, [
  { id: 'focus', content: '# 专注练习\n\n## 原则\n\n[[不存在的目标]]' },
  { id: 'mention', content: '# 阅读记录\n\n今天学习了**专注练习**。\n\n`专注练习`' },
  { id: 'ref', content: '# 关联资料\n\n[[专注练习#原则|章节别名]]\n\n![[专注练习#原则]]\n\n`[[专注练习#原则]]`' },
  { id: 'omit', content: '# 选择保留\n\n[[memo:focus#专注练习|原题]]' },
  { id: 'other', content: '# 第三方\n\n[[另一个空链接]]\n\n以后复习专注方法。' },
].map(note => ({ ...note, editorMode: 'markdown', createdAt: stamp, updatedAt: stamp, tags: [] })))
const app = await openApp(url + '#view=all', { data, width: 1160, height: 850 })
const { waitFor, evaluate } = app
const tool = 'document.querySelector(".fl-link-tools")'
const dialog = 'document.querySelector(".fl-link-tools dialog")'
const title = 'document.querySelector(".fl-reading-body [data-heading]")?.textContent'
const waitText = async (text) => waitFor(tool + '?.innerText.includes(' + JSON.stringify(text) + ')', text)
async function readSource(id, title) {
  await evaluate('location.hash="#view=focus:' + id + '"')
  await waitFor('!!document.querySelector(".fl-reading-body [data-memo-id=' + id + ']")', title)
  await app.clickInMemo(title, '编辑')
  return evaluate('document.querySelector(".fl-reading-body .fl-memo-edit textarea").value')
}
try {
  await app.unlock()
  await evaluate('location.hash="#view=focus:focus"')
  await waitFor('!!' + tool, 'link tools')
  assert.equal(await evaluate(tool + '.querySelector(".fl-link-toggle").ariaExpanded'), 'false')
  await app.clickLabel('双链管理')
  await waitText('今天学习了')
  assert.equal(await evaluate(tool + '.querySelectorAll(".fl-link-hit").length'), 1)
  await app.clickLabel('转为双链')
  await waitFor(dialog + '?.innerText.includes("[[memo:focus|专注练习]]")', 'stable id preview')
  await evaluate(dialog + '.querySelector(".fl-button-ghost[aria-label=关闭]").click()')
  await waitText('今天学习了')
  await app.clickLabel('失效链接')
  await waitText('不存在的目标')
  await app.clickLabel('定位原文')
  assert.equal(await evaluate('document.activeElement.dataset.wiki'), '不存在的目标')
  await evaluate(tool + '.querySelector("input[type=checkbox]").click()')
  await waitText('另一个空链接')
  await app.clickLabel('重命名标题')
  await app.replaceText('.fl-link-tools input[aria-label=新标题]', '专注方法')
  await app.clickLabel('预览修改')
  await waitFor(dialog + '?.innerText.includes("将修改 3 篇笔记")', 'review list')
  assert.equal(await evaluate(title), '专注练习')
  assert(await evaluate(dialog + '.innerText.includes("[[专注方法#原则|章节别名]]")'))
  await evaluate('[...' + dialog + '.querySelectorAll("label")].find(el => el.innerText.includes("选择保留")).querySelector("input").click()')
  await waitFor(dialog + '?.innerText.includes("将修改 2 篇笔记")', 'unchecked note excluded')
  await app.clickLabel('确认并保存')
  await waitText('已更新 2 篇笔记')
  await waitFor(title + ' === "专注方法"', 'renamed title')
  const ref = await readSource('ref', '关联资料')
  assert.equal(ref, '# 关联资料\n\n[[专注方法#原则|章节别名]]\n\n![[专注方法#原则]]\n\n`[[专注练习#原则]]`')
  await evaluate('location.hash="#view=focus:focus"')
  await waitFor('!!' + tool, 'back to renamed note')
  await app.clickLabel('双链管理')
  await waitText('以后复习专注方法')
  await app.cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 820, mobile: true, deviceScaleFactor: 1 })
  await app.clickLabel('转为双链')
  assert(await evaluate(dialog + '.scrollWidth <= ' + dialog + '.clientWidth + 1'), 'preview fits phone screen')
  await app.clickLabel('确认并保存')
  await waitText('已更新 1 篇笔记')
  const linked = await readSource('other', '第三方')
  assert(linked.includes('以后复习[[memo:focus|专注方法]]。'))
  // The name changed but unlinked prose was never replaced.
  const mention = await readSource('mention', '阅读记录')
  assert(mention.includes('今天学习了**专注练习**'))
  const omitted = await readSource('omit', '选择保留')
  assert.equal(omitted, '# 选择保留\n\n[[memo:focus#专注练习|原题]]')
  console.log('Unlinked mentions, broken links, rename preview, aliases, embeds and literal code passed.')
} finally {
  app.close()
}
