/**
 * Operate the running app in a real browser.
 *
 * Every other check in this repository stops at "it rendered": the unit tests
 * render to a string, and `screenshot.mjs` looks at a page it never touches. This
 * one types into the composer, sends, and then inspects what the app tried to
 * persist — which is the only way to know the interactive path works, and the only
 * place the browser-side of the encryption claim can be checked.
 *
 * Usage:
 *   node scripts/interact.mjs [app-url] [--size WxH]
 *
 * Requires the dev server (`pnpm dev`) or a static host to be running, and Chrome
 * or Edge installed.
 */

import { fixture, openApp } from './harness.mjs'

const argv = process.argv.slice(2)

/**
 * Parse the arguments.
 *
 * Written as a walk rather than `find(arg => !arg.startsWith('--'))`: that
 * shorthand reads the *value* of `--size` as the URL when no URL is given, so
 * `interact.mjs --size 420x900` tried to navigate to "420x900". It only worked
 * while the URL happened to come first.
 * @param args - the raw arguments.
 * @returns the URL and the viewport.
 */
function parseArgs(args) {
  const options = { url: 'http://127.0.0.1:5273/', width: 1280, height: 1000 }
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index]
    if (arg === '--size') {
      const [width, height] = (args[index += 1] ?? '').split('x').map(Number)
      if (!width || !height) throw new Error('--size wants WxH, e.g. 420x900')
      options.width = width
      options.height = height
    } else if (arg !== undefined && arg.startsWith('--')) {
      throw new Error(`unknown option: ${arg}`)
    } else if (arg !== undefined) {
      options.url = arg
    }
  }
  return options
}

const { url, width, height } = parseArgs(argv)

/** A string distinctive enough that finding it anywhere is unambiguous. */
const MARKER = '交互测试标记-Zx9'
/** The tag written alongside it, which must also never be persisted in the clear. */
const TAG = '交互'

let failures = 0

/**
 * Record a check.
 * @param ok - whether it passed.
 * @param label - what was checked.
 * @param detail - extra context, shown only on failure.
 */
function check(ok, label, detail = '') {
  if (ok) {
    console.log(`  ok    ${label}`)
  } else {
    failures += 1
    console.log(`  FAIL  ${label}${detail === '' ? '' : ` — ${detail}`}`)
  }
}

const leapDay = '2004-02-29T12:00:00.000Z'
const app = await openApp(url, { width, height, data: await fixture(354, [{
  id: 'leap-day', content: '第355篇\n下午去了闰日图书馆\n#日记/2004/02/29',
  createdAt: leapDay, updatedAt: leapDay, editorMode: 'markdown',
}]) })

try {
  await app.unlock()
  console.log('unlocked through the real form')

  // ── the starting point ─────────────────────────────────────────────────────
  const before = await app.evaluate('document.querySelectorAll(".fl-memo").length')
  check(before === 20, 'only the first page of the 365-note fixture is mounted', `${before} memos`)
  check(await app.evaluate('document.querySelector(".fl-pagination [aria-label=下一页]").getBoundingClientRect().right <= innerWidth'),
    'the next-page control fits inside the viewport')
  await app.clickLabel('下一页')
  await app.waitFor('location.hash.includes("page=2")', 'the second page URL')
  check((await app.memos())[0]?.includes('第11篇'), 'the second page starts after the first 20 notes')
  await app.typeInto('.fl-search input', '第355篇')
  await app.waitFor('document.querySelectorAll(".fl-memo").length === 1', 'cross-page search')
  check((await app.memos())[0]?.includes('第355篇'), 'search includes the oldest page')
  await app.clearText('.fl-search input')
  await app.waitFor('document.querySelector(".fl-pagination") !== null', 'pagination to return')
  check(!await app.evaluate('location.hash.includes("page=")'), 'clearing search returns to page one')

  // Exercise the actual focused field. Refocusing before each key would mask
  // both the toolbar losing the caret and Tab moving to the file picker.
  const press = async (key, modifiers = 0) => {
    const codes = { Tab: 9, Enter: 13, ArrowUp: 38, ArrowDown: 40, ArrowRight: 39, b: 66 }
    const event = { key, code: key === 'b' ? 'KeyB' : key, windowsVirtualKeyCode: codes[key], modifiers }
    await app.cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...event })
    await app.cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...event })
  }
  const expectEditor = async (expected, label) => {
    const text = await app.evaluate('document.activeElement?.value')
    check(text === expected, label, JSON.stringify(text))
  }
  await app.clickLabel('任务清单')
  await expectEditor('- [ ] ', 'a blank line starts a checklist and keeps focus')
  check(await app.evaluate('!document.querySelector(".fl-mode-switch")'), 'a started Markdown draft cannot change type')
  await app.cdp.send('Input.insertText', { text: '计划' })
  await press('Enter')
  await press('Tab')
  await expectEditor('- [ ] 计划\n  - [ ] ', 'Enter continues the checklist and Tab nests the new item')
  await press('Tab', 8)
  await press('Enter')
  await expectEditor('- [ ] 计划\n', 'Shift+Tab outdents and Enter leaves an empty item')
  await app.clearText('.fl-composer textarea')
  await app.typeInto('.fl-composer textarea', '@')
  await press('ArrowDown')
  await press('Enter')
  check(await app.evaluate('document.activeElement.value.startsWith("@[")'), 'Enter accepts the memo reference')
  await app.clearText('.fl-composer textarea')

  await app.replaceText('.fl-composer textarea', '第一行\n／待办')
  await app.waitFor('!!document.querySelector(".fl-slash [aria-selected=true]")', 'a matching slash command')
  await press('Tab')
  await expectEditor('第一行\n- [ ] ', 'Tab inserts a checklist on the command line')
  await app.cdp.send('Input.insertText', { text: '读书' })
  await app.evaluate(`document.activeElement.dispatchEvent(new InputEvent('beforeinput', {
    bubbles: true, cancelable: true, inputType: 'insertLineBreak',
  }))`)
  await expectEditor('第一行\n- [ ] 读书\n- [ ] ', 'a mobile line break continues the list without keydown')
  await app.replaceText('.fl-composer textarea', '1. 甲\n2. 乙\n  - 子项\n3. 丙')
  await app.evaluate('document.activeElement.setSelectionRange(9, 9)')
  await press('Tab')
  await expectEditor('1. 甲\n  1. 乙\n    - 子项\n2. 丙', 'Tab moves a complete branch and renumbers siblings')
  await press('Tab', 8)
  await expectEditor('1. 甲\n2. 乙\n  - 子项\n3. 丙', 'outdent restores the hierarchy')
  await app.replaceText('.fl-composer textarea', '记录\n下一行')
  await app.evaluate('document.activeElement.select()')
  await press('b', 2)
  await expectEditor('**记录**\n**下一行**', 'bold is applied independently to each line')
  await app.replaceText('.fl-composer textarea', '文档')
  await app.evaluate(`(() => {
    const el = document.activeElement
    el.select()
    const data = new DataTransfer()
    data.setData('text/plain', 'https://example.org/')
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
  })()`)
  await expectEditor('[文档](https://example.org/)', 'a pasted URL links selected text')
  await app.replaceText('.fl-composer textarea', '写作')
  await app.evaluate('document.activeElement.select()')
  await press('(')
  await expectEditor('(写作)', 'paired punctuation wraps the selection')
  await app.evaluate(`(() => {
    const el = document.activeElement
    el.select()
    const data = new DataTransfer()
    data.setData('text/html', '<h2>阅读</h2><p><strong>书目</strong>与<a href="https://example.org/">资料</a></p>')
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
  })()`)
  await expectEditor('## 阅读\n\n**书目**与[资料](https://example.org/)', 'pasted web content becomes Markdown')
  await app.replaceText('.fl-composer textarea', '# 今天\n散步\n## 路线\n公园\n# 明天\n看书')
  await app.waitFor('!!document.querySelector(".fl-md-row .fl-fold")', 'foldable headings')
  await app.evaluate('document.querySelector(".fl-md-row .fl-fold").click()')
  await app.waitFor('!document.querySelector(".fl-md-row h2")', 'collapsed descendants')
  await app.evaluate('document.querySelector(".fl-md-row .fl-fold").click()')
  await app.waitFor('!!document.querySelector(".fl-md-row h2")', 'expanded descendants')
  await expectEditor('# 今天\n散步\n## 路线\n公园\n# 明天\n看书', 'folding never changes the source')
  await app.replaceText('.fl-composer textarea', '```js\nconst count = 42\n```\n尾行')
  await app.waitFor('document.querySelector(".fl-md-live .fl-code [data-syntax=keyword]")?.textContent === "const"',
    'a JavaScript keyword to highlight in place')
  await app.evaluate(`Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
    writeText: async text => { window.__copiedCode = text },
  } })`)
  await app.evaluate('document.querySelector(".fl-md-live .fl-code-head button").click()')
  check(await app.evaluate('window.__copiedCode === "const count = 42"'), 'copy code omits markup and controls')
  await app.evaluate('delete navigator.clipboard')
  await app.replaceText('.fl-composer textarea', '```mermaid\nunsupported example\n```\n尾行')
  await app.waitFor('document.querySelector(".fl-md-live .fl-code-head small")?.textContent.includes("无法预览")',
    'an unsupported diagram to fall back to the original code')
  check(await app.evaluate('document.querySelector(".fl-md-live .fl-code code")?.textContent === "unsupported example"'),
    'unsupported diagrams retain their source')

  await app.replaceText('.fl-composer textarea', '# 心流\n- [ ] 阅读\n[[深度')
  await app.waitFor('document.querySelector(".fl-md-live h1")?.textContent === "心流"', 'an inactive heading to render')
  await app.waitFor('document.querySelector(\'.fl-suggest[aria-label="双链建议"] [data-active="true"] .fl-suggest-memo-text\')?.textContent === "[[深度工作]]"',
    'a matching topic before incidental prose')
  await press('Enter')
  await expectEditor('# 心流\n- [ ] 阅读\n[[深度工作]]', 'Enter completes a topic without adding a duplicate bracket')
  await app.evaluate('document.querySelector(".fl-md-live .fl-task-box").click()')
  await expectEditor('# 心流\n- [x] 阅读\n[[深度工作]]', 'in-place tasks toggle the original source line')
  await press('ArrowUp')
  await app.waitFor('!!document.querySelector(".fl-md-live .fl-memo-link")', 'an inactive wikilink to render')
  check(await app.evaluate('!document.querySelector(".fl-md-live .fl-task-box")'), 'only the active line reveals task markup')
  await app.clickLabel('原位预览')
  check(await app.evaluate('!document.querySelector(".fl-md-live") && document.activeElement.value.includes("[[深度工作]]")'),
    'disabling live rendering preserves the focused source and content')
  await app.clickLabel('原位预览')
  await app.replaceText('.fl-composer textarea', '| 日期 | 活动 |\n| --- | --- |\n| 周三 | 散步 |\n明天')
  await app.waitFor('!!document.querySelector(".fl-md-live td:last-child")', 'an in-place table')
  await app.evaluate(`document.querySelector(".fl-md-live td").dispatchEvent(
    new MouseEvent("click", { bubbles: true, shiftKey: true }))`)
  await app.waitFor('document.activeElement.matches(".fl-inline-cell")', 'a quick table cell editor')
  await app.replaceText('.fl-inline-cell', '周四')
  await press('Enter')
  await expectEditor('| 日期 | 活动 |\n| --- | --- |\n| 周四 | 散步 |\n明天', 'Shift-click edits one table cell in place')
  await app.evaluate('document.querySelector(".fl-md-live td:last-child").click()')
  await app.waitFor('document.activeElement.value === "散步"', 'clicked table cell to receive focus')
  await app.replaceText('.fl-table-cell:focus', '阅读')
  await app.clickLabel('替换表格')
  check(await app.evaluate('document.activeElement.value.includes("阅读") && document.activeElement.value.endsWith("\\n明天")'),
    'editing a table preserves surrounding source')
  await app.replaceText('.fl-composer textarea', '# 周记\n- [ ] 写总结\n## 下一步\n明天')
  await app.clickLabel('实时预览')
  await app.waitFor('document.querySelector(".fl-md-preview h2")?.textContent === "下一步"', 'live headings')
  await app.evaluate('document.querySelector(".fl-md-preview .fl-task-box").click()')
  await expectEditor('# 周记\n- [x] 写总结\n## 下一步\n明天', 'checking a preview task changes the correct source line')
  await app.evaluate(`(() => {
    const menu = document.querySelector('select[aria-label="跳转到标题"]')
    menu.selectedIndex = 2
    menu.dispatchEvent(new Event('change', { bubbles: true }))
  })()`)
  check(await app.evaluate('document.activeElement.selectionStart === document.activeElement.value.indexOf("##")'),
    'the contents menu jumps to the heading in the source')
  await app.clickLabel('实时预览')
  await app.clearText('.fl-composer textarea')

  // ── type it the way a person does ──────────────────────────────────────────
  await app.typeInto('.fl-composer textarea', `${MARKER} #${TAG}`)
  const typed = await app.evaluate('document.querySelector(".fl-composer textarea").value')
  check(
    typeof typed === 'string' && typed.includes(MARKER),
    'the composer accepted the text',
    `value was ${JSON.stringify(typed)}`,
  )

  await app.evaluate('document.activeElement.select()')
  await press('b', 2)
  await expectEditor(`**${typed}**`, 'Ctrl+B formats the selection')
  await press('b', 2)
  await expectEditor(typed, 'a second Ctrl+B restores the selected text')
  await app.waitFor('document.querySelector(".fl-draft-status")?.textContent === "草稿已存本机"', 'encrypted backup')
  check(
    await app.evaluate(`!JSON.stringify(localStorage).includes(${JSON.stringify(MARKER)})`),
    'local drafts do not expose the memo in the clear',
  )
  await app.clickLabel('发送')

  // ── it appears, without a reload ───────────────────────────────────────────
  await app.waitFor(
    `document.body.innerText.includes(${JSON.stringify(MARKER)})`,
    'the new memo to appear in the feed',
  )
  const after = await app.evaluate('document.querySelectorAll(".fl-memo").length')
  check(after === before && await app.evaluate('document.querySelector(".fl-page-range").textContent.includes("共 366 条")'),
    'adding one memo updates the total and keeps the first page bounded')

  const composerAfter = await app.evaluate('document.querySelector(".fl-composer textarea").value')
  check(composerAfter === '', 'the composer cleared itself', JSON.stringify(composerAfter))

  // The tag has to be recognised from the body, not sent as a field.
  const tags = await app.evaluate(
    '[...document.querySelectorAll(".fl-memo-tag")].map((node) => node.textContent)',
  )
  check(
    Array.isArray(tags) && tags.some((tag) => String(tag).includes(TAG)),
    'the tag was parsed out of the body',
    JSON.stringify(tags),
  )

  // ── and it is persisted, encrypted ─────────────────────────────────────────
  // The auto-save is debounced, so this is the first thing that proves the write
  // path ran at all rather than merely updating the view.
  await app.waitFor('(window.__flomoWrites ?? []).length > 0', 'the app to persist the memo')
  const writes = await app.writes()

  check(
    writes.some((write) => write.path.startsWith('data/')),
    'the memo was written to a monthly shard',
    JSON.stringify(writes.map((write) => write.path)),
  )

  // The point of the whole project, checked from the browser rather than from the
  // service: what left the app is ciphertext, and the plaintext is nowhere in it.
  const leakedBody = writes.filter((write) => write.body.includes(MARKER))
  const leakedTag = writes.filter((write) => write.body.includes(`#${TAG}`))
  check(leakedBody.length === 0, 'no write contains the memo body in the clear')
  check(leakedTag.length === 0, 'no write contains the tag in the clear')

  const total = writes.reduce((sum, write) => sum + write.body.length, 0)
  check(total > 0, 'the writes actually carried a payload', `${total} bytes across ${writes.length} writes`)

  // ── the rest of the app is still reachable ─────────────────────────────────
  // On a narrow viewport the sidebar becomes a horizontal strip. It used to be
  // hidden outright, which left a phone with no navigation at all — so navigating
  // is the check that matters most at that size, and it is never exercised by
  // looking at a screenshot.
  const title = () => app.evaluate('document.querySelector(".fl-column-title")?.textContent ?? ""')

  await app.clickLabel('每日回顾')
  await app.waitFor(
    'document.querySelector(".fl-column-title")?.textContent?.includes("每日回顾") === true',
    'the review view',
  )
  check(true, 'the review view opens by clicking its nav item')

  await app.clickLabel('随机漫步')
  await app.waitFor(
    'document.querySelector(".fl-column-title")?.textContent?.includes("随机漫步") === true',
    'the random view',
  )
  check(true, 'the random view opens by clicking its nav item')

  await app.clickLabel('全部')
  await app.waitFor(
    'document.querySelector(".fl-column-title")?.textContent?.includes("全部") === true',
    'the all view',
  )
  check(true, 'and back to everything')
  check(
    typeof (await title()) === 'string',
    'the column title is readable at this size',
  )

  // ── search filters what is on screen ───────────────────────────────────────
  await app.typeInto('.fl-search input', MARKER)
  await app.waitFor(
    `document.querySelectorAll(".fl-memo").length < ${before + 1}`,
    'the feed to filter down to the search hit',
  )
  const hits = await app.evaluate('document.querySelectorAll(".fl-memo").length')
  check(hits === 1, 'search narrows the feed to the one matching memo', `${hits} shown`)

  // Clearing matters: a live filter hides most of the feed, so anything that looks
  // for a different memo afterwards would fail on a DOM that is behaving correctly.
  await app.clearText('.fl-search input')
  await app.waitFor(
    `document.querySelectorAll(".fl-memo").length > 1`,
    'the feed to come back',
  )
  check(true, 'clearing the search restores the feed')
  // ── editing an existing note ───────────────────────────────────────────────
  // The only UI path that rewrites data that already exists, which makes it the
  // riskiest one here: a bug does not add a note, it replaces one.
  const EDITED = `${MARKER}-已改`
  await app.clickInMemo(MARKER, '编辑')
  await app.replaceText('.fl-memo-edit textarea', '1. 第一项')
  check(await app.evaluate('!document.querySelector(".fl-memo-edit .fl-mode-switch") && !!document.querySelector(".fl-memo-edit .fl-mode-icon[aria-label=Markdown]")'),
    'the saved Markdown note shows a fixed type icon')
  await press('Enter')
  await expectEditor('1. 第一项\n2. ', 'the inline editor continues a numbered list')
  await app.replaceText('.fl-memo-edit textarea', EDITED)
  await app.clickLabel('保存')
  await app.waitFor(
    `document.body.innerText.includes(${JSON.stringify(EDITED)})`,
    'the edited body to appear',
  )
  const bodies = await app.memos()
  check(
    bodies.some((body) => String(body).includes(EDITED)),
    'the edit replaced the body',
    JSON.stringify(bodies),
  )
  check(
    !bodies.some((body) => String(body).includes(MARKER) && !String(body).includes(EDITED)),
    'and the old body is gone rather than duplicated',
  )

  // ── pinning reorders the feed ──────────────────────────────────────────────
  // Note that the newly captured memo is not necessarily first: the fixture carries
  // memos stamped later in the day than the moment this runs, so "newest" and "top"
  // are not the same thing here. What matters is that the target starts somewhere
  // other than the top, and that pinning moves it.
  const target = '晚饭后散步'
  const beforePin = await app.memos()
  check(
    !String(beforePin[0]).includes(target),
    'the memo about to be pinned does not already start at the top',
    JSON.stringify(beforePin[0]),
  )

  await app.clickInMemo(target, '置顶')
  await app.waitFor(
    `document.querySelector(".fl-memo")?.innerText.includes(${JSON.stringify(target)}) === true`,
    'the pinned memo to hoist to the top',
  )
  check(true, 'pinning hoists a memo to the top of the feed')

  await app.clickInMemo(target, '取消置顶')
  await app.waitFor(
    `document.querySelector(".fl-memo")?.innerText.includes(${JSON.stringify(target)}) === false`,
    'the unpinned memo to fall back',
  )
  const afterUnpin = await app.memos()
  check(
    !String(afterUnpin[0]).includes(target),
    'and unpinning really moves it back, rather than only relabelling the button',
    JSON.stringify(afterUnpin[0]),
  )

  // ── the plaintext guarantee holds for rewrites, not only for the first capture ─
  // An edit rewrites a shard that already exists, which is a different code path
  // from appending to an empty one.
  await app.waitFor(
    `(window.__flomoWrites ?? []).length > ${writes.length}`,
    'the edit to be persisted',
  )
  const laterWrites = await app.writes()
  check(
    laterWrites.length > writes.length,
    'editing and pinning produced further writes',
    `${writes.length} -> ${laterWrites.length}`,
  )
  check(
    !laterWrites.some((write) => write.body.includes(EDITED)),
    'no write contains the edited body in the clear',
  )
  check(
    !laterWrites.some((write) => write.body.includes(target)),
    'nor the memo that was pinned, in the clear',
  )

  await app.clickLabel('日记')
  const diary = '.fl-composer-tall textarea'
  await app.replaceText(diary, '日记自动保存')
  await app.clickLabel('增加缩进')
  await expectEditor('  日记自动保存', 'the touch toolbar indents the current line')
  await app.clickLabel('减少缩进')
  await expectEditor('日记自动保存', 'the touch toolbar outdents it')
  await app.clickLabel('全部')
  await app.waitFor('document.body.innerText.includes("日记自动保存")', 'the diary to save after leaving its view')
  await app.clickLabel('日记')
  await app.waitFor('document.querySelector(".fl-draft-status")?.textContent === "已同步"', 'diary sync')
  check(
    await app.evaluate('document.querySelector(".fl-composer-tall textarea").value.startsWith("日记自动保存\\n#日记/")'),
    'the synced diary reopens with its date and content',
  )
  const outline = '- 计划\n  - [ ] 复盘\n- 生活'
  check(await app.evaluate('!document.querySelector(".fl-composer-tall .fl-mode-switch")'), 'a saved diary has a fixed type')
  await app.clickLabel('前一天')
  await app.clickLabel('大纲')
  await app.evaluate(`(() => {
    const data = new DataTransfer()
    data.setData('text/plain', ${JSON.stringify(outline)})
    document.querySelector('.fl-outline-field textarea').dispatchEvent(new ClipboardEvent('paste', {
      clipboardData: data, bubbles: true, cancelable: true,
    }))
  })()`)
  await app.waitFor('document.querySelectorAll(".fl-outline-row").length === 3', 'outline paste')
  await app.clickLabel('只看一级')
  check(await app.evaluate('document.querySelectorAll(".fl-outline-row").length === 2'), 'folding shows only roots')
  await app.clickLabel('聚焦计划')
  check(await app.evaluate('document.querySelector(".fl-outline-field textarea")?.value === "复盘"'), 'zoom reveals the folded branch')
  await app.clickLabel('整篇日记')
  await app.clickLabel('全部展开')
  await app.replaceText('.fl-outline-row:last-of-type textarea', '生活')
  await app.evaluate('document.activeElement.setSelectionRange(0, 0)')
  await press('ArrowUp')
  await expectEditor('复盘', 'ArrowUp at the start selects the previous visible item')
  await press('ArrowDown')
  await expectEditor('生活', 'ArrowDown at the end selects the next visible item')
  await press('Tab')
  check(await app.evaluate('!document.querySelector(".fl-mode-switch") && document.querySelectorAll(".fl-outline-row[data-root=false]").length === 2'),
    'Tab nests a branch and the outline has no mode switch')
  await app.clickLabel('只看一级')
  await app.clickLabel('查找')
  await app.replaceText('.fl-find input', '复盘')
  await app.waitFor('document.querySelector(".fl-outline-snippet mark")?.textContent === "复盘"', 'highlighting a folded search result')
  await app.clickLabel('定位')
  await expectEditor('复盘', 'search reveals and focuses a hidden item')
  await press('ArrowRight', 2)
  await app.cdp.send('Input.insertText', { text: '整理资料' })
  await expectEditor('整理资料', 'Ctrl+Right creates a focused child')
  await app.clickLabel('拖动复盘')
  await app.clickLabel('AI 提取待办')
  check(await app.evaluate('document.querySelector(".fl-day-panel textarea").value') === '- [ ] 复盘\n  - 整理资料',
    'the AI preview contains only the selected branch')
  check(await app.evaluate('(window.__aiCalls ?? []).length') === 0, 'preview never invokes an AI provider')
  await app.clickLabel('取消')
  await app.clickLabel('跨日汇总')
  await app.clickLabel('任务')
  check(await app.evaluate('document.querySelector(".fl-day-hit")?.textContent.includes("复盘") === true'),
    'the review includes tasks from the active day')
  await app.clickLabel('导出筛选结果')
  check(await app.evaluate('document.querySelector(".fl-day-panel textarea").value.includes("- [ ] 计划 › 复盘")'),
    'the task export includes its project and checkbox')
  await app.clickLabel('返回筛选')
  await app.clickLabel('关闭汇总')
  await app.clickLabel('查找')
  await app.replaceText('.fl-find input', '复盘')
  await app.clickLabel('替换')
  await app.replaceText('.fl-find input[type=text]', '回顾')
  await app.clickLabel('全部替换')
  check(await app.evaluate('document.querySelector(".fl-outline-snippet mark")?.textContent === "复盘"'),
    'replace all waits for confirmation')
  await app.clickLabel('确认替换 1 处')
  check(await app.evaluate('!!document.querySelector("textarea[aria-label=\\"大纲项 回顾\\"]")'),
    'the confirmed replacement updates the label')
  await app.clickLabel('撤销')
  check(await app.evaluate('!!document.querySelector("textarea[aria-label=\\"大纲项 复盘\\"]")'),
    'one undo restores the original branch')
  await app.clickLabel('关闭查找')
  await app.clickLabel('后一天')
  await app.clickLabel('前一天')
  await app.waitFor('!!document.querySelector(".fl-composer-tall .fl-outline")', 'the first diary to reopen in outline mode')
  await app.clickLabel('后一天')
  check(await app.evaluate('!!document.querySelector(".fl-composer-tall .fl-md-source textarea")'),
    'each diary restores its own editor mode')
  await app.clickLabel('前一天')
  await app.clickLabel('全部展开')
  await app.evaluate(`(async () => {
    const canvas = document.createElement('canvas')
    canvas.width = 64
    canvas.height = 32
    canvas.getContext('2d').fillRect(0, 0, 64, 32)
    const blob = await new Promise(resolve => canvas.toBlob(resolve))
    const transfer = new DataTransfer()
    transfer.items.add(new File([blob], 'capture.png', { type: 'image/png' }))
    transfer.setData('text/plain', 'capture.png')
    const field = document.querySelector('textarea[aria-label="大纲项 复盘"]')
    field.focus()
    field.setSelectionRange(1, 1)
    field.dispatchEvent(new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true }))
  })()`)
  await app.waitFor('document.querySelector(".fl-outline-image img")?.naturalWidth === 64', 'decrypted pasted image')
  const withImage = await app.evaluate('document.querySelector(".fl-outline-image").closest(".fl-outline-row").querySelector("textarea").value')
  check(withImage === '复▧盘', 'a pasted screenshot has one caret stop without exposing its path')
  await app.evaluate('document.querySelector(".fl-outline-image .fl-size-handle").focus()')
  await press('ArrowRight')
  await press('ArrowRight')
  await app.waitFor('document.querySelector(".fl-outline-image img")?.width === 84', 'two keyboard image adjustments')
  // Inspect the ClipboardItem in isolation, leaving the user's clipboard alone.
  await app.evaluate(`Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
    write: async ([item]) => {
      const png = await item.getType('image/png')
      const bitmap = await createImageBitmap(png)
      window.__copiedImage = [png.type, bitmap.width, bitmap.height]
      bitmap.close()
    },
  } })`)
  await app.clickLabel('复制图片')
  await app.waitFor('!!window.__copiedImage', 'copying a decoded attachment')
  check(await app.evaluate('window.__copiedImage.join(",") === "image/png,64,32"'),
    'copy image writes a full-size PNG to the clipboard')
  await app.evaluate('delete navigator.clipboard')
  await app.clickLabel('撤销')
  await app.waitFor('document.querySelector(".fl-outline-image img")?.width === 74', 'undoing one image width adjustment')
  await app.clickLabel('撤销')
  await app.waitFor('document.querySelector(".fl-outline-image img")?.width === 64', 'restoring the default image width')
  await app.clickLabel('撤销')
  check(await app.evaluate('!document.querySelector(".fl-outline-image") && !!document.querySelector(`textarea[aria-label="大纲项 复盘"]`)'),
    'one undo removes just the image')
  await app.clickLabel('重做')
  await app.waitFor('document.querySelector(".fl-outline-image img")?.naturalWidth === 64', 'restored thumbnail')
  const taskLayout = `(() => {
    const row = document.querySelector(".fl-outline-image").closest(".fl-outline-row")
    const text = row.querySelector(".fl-outline-content")
    const css = getComputedStyle(text)
    return [text.offsetLeft, css.fontSize, css.lineHeight, css.fontWeight, row.querySelector("img").width].join("/")
  })()`
  const editingLayout = await app.evaluate(taskLayout)
  await app.clickLabel('保存日记')
  await app.clickLabel('全部')
  await app.waitFor('document.querySelector(".fl-memo-body .fl-task img")?.naturalWidth === 64',
    'the saved task image to render in the feed')
  check(true, 'the nested task still displays the image outside the editor')
  check(await app.evaluate('!!document.querySelector(".fl-task img").closest(".fl-memo").querySelector(".fl-memo-head .fl-mode-icon[aria-label=大纲]")'),
    'the outline card has a type icon in its timestamp row')
  check(await app.evaluate(taskLayout) === editingLayout, 'reading and editing share task indentation, type and image width')
  await app.clickLabel('折叠计划')
  check(await app.evaluate('!document.querySelector(".fl-memo-body .fl-task img")'), 'folding a saved branch hides the nested task')
  await app.clickLabel('展开计划')
  await app.evaluate('document.querySelector(".fl-task .fl-outline-image").closest(".fl-outline-row").querySelector("input").click()')
  await app.waitFor('!!document.querySelector(".fl-outline-reader [data-done=true] .fl-task .fl-outline-image")',
    'checking the nested task in the reader')
  await app.clickLabel('折叠计划')
  await app.clickInMemo('计划', '编辑')
  await app.waitFor('!!document.querySelector(".fl-memo-edit [aria-label=展开计划]")', 'the editor to retain the folded branch')
  await app.clickLabel('展开计划')
  check(await app.evaluate('!!document.querySelector(".fl-memo-edit [data-done=true] .fl-outline-image")'),
    'the saved checkbox and fold state survive returning to the editor')
  await app.evaluate('document.querySelector(".fl-memo-edit .fl-outline-grip").click()')
  await app.clickLabel('标色和备注')
  await app.clickLabel('绿色')
  await app.replaceText('.fl-annotation textarea', '周末提醒')
  await app.clickLabel('保存标注')
  await app.waitFor('document.querySelector(".fl-memo-edit [data-color=mint] .fl-node-note")?.textContent === "周末提醒"',
    'the annotation on the edited branch')
  await app.evaluate('document.querySelector(".fl-memo-edit-actions .fl-button-primary").click()')
  await app.waitFor('document.querySelector(".fl-outline-reader [data-color=mint] .fl-node-note")?.textContent === "周末提醒"',
    'the saved annotation in the reader')
  check(true, 'outline annotations look the same after saving')
  await app.clickInMemo('周末提醒', '删除')
  await app.clickLabel('确认移入回收站？')
  await app.waitFor('!document.querySelector(".fl-outline-reader .fl-node-note")', 'the note to leave the feed')
  await app.clickLabel('回收站')
  await app.waitFor('document.querySelector(".fl-trash pre")?.textContent.includes("周末提醒")', 'readable trash contents')
  await app.clickLabel('恢复笔记')
  await app.clickLabel('关闭回收站')
  await app.waitFor('document.querySelector(".fl-outline-reader .fl-node-note")?.textContent === "周末提醒"', 'restored outline')
  check(true, 'the recycle bin restores the original outline and note')
  await app.clickLabel('日记回顾')
  await app.clickLabel('跨日搜索')
  await app.replaceText('.fl-journal input[type=search]', '闰日图书馆')
  await app.waitFor('document.querySelector(".fl-journal mark")?.textContent === "闰日图书馆"', 'a diary search result')
  await app.evaluate('document.querySelector(".fl-journal .fl-day-hit button").click()')
  await app.waitFor('document.activeElement?.value?.includes("闰日图书馆")', 'the matching Markdown diary')
  check(await app.evaluate('((el) => el.value.slice(el.selectionStart, el.selectionEnd))(document.activeElement)') === '闰日图书馆',
    'cross-day search selects the matching phrase')
  await app.clickLabel('切换段落书签')
  await app.clickLabel('返回日记回顾')
  check(await app.evaluate('document.querySelector(".fl-journal input[type=search]").value === "闰日图书馆"'),
    'returning from a diary preserves the search')
  await app.clickLabel('日记书签')
  check(await app.evaluate('document.querySelector(".fl-journal .fl-day-hit")?.textContent.includes("2004-02-29")'),
    'a Markdown bookmark points back to its leap day')
  await app.clickLabel('跨日搜索')
  await app.replaceText('.fl-journal input[type=search]', '整理资料')
  await app.waitFor('!!document.querySelector(".fl-journal mark")', 'the nested outline result')
  await app.evaluate('document.querySelector(".fl-journal .fl-day-hit button").click()')
  await app.waitFor('document.activeElement?.value?.includes("整理资料")', 'outline search to reveal a nested node')
  check(true, 'cross-day search opens the matching outline node')

  // Reuse the encrypted screenshot uploaded above. Even a short-lived switch to
  // the image's source line discards this element and its decrypted object URL.
  await app.clickLabel('后一天')
  const ref = await app.evaluate('window.__flomoWrites.find(w => w.path.startsWith("media/")).path.slice(6)')
  await app.replaceText('.fl-composer-tall .fl-md-source textarea', `上文\n说明\n![截图](${ref})\n尾行`)
  await app.evaluate('document.activeElement.setSelectionRange(5, 5)')
  await app.waitFor('document.querySelector(".fl-md-live img")?.naturalWidth === 64', 'the Markdown picture')
  await app.evaluate('void (window.__picture = document.querySelector(".fl-md-live img"))')
  const samePicture = 'window.__picture.isConnected && document.querySelector(".fl-md-live img") === window.__picture'
  for (const text of ['a', 'b', '中文']) await app.cdp.send('Input.insertText', { text })
  await expectEditor(`上文\n说明ab中文\n![截图](${ref})\n尾行`, 'typing stays on the line immediately above a picture')
  check(await app.evaluate(samePicture), 'typing above an image keeps its decrypted preview mounted')
  // rawKeyDown only tests handlers. A plain textarea also needs the text event.
  await app.cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' })
  await app.cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 })
  await app.waitFor('document.activeElement.value.includes("中文\\n\\n![截图]")', 'a new line before the picture')
  check(await app.evaluate(samePicture), 'a line break above an image preserves the same element')
  await app.cdp.send('Input.insertText', { text: '- 任务' })
  await press('Enter')
  await app.waitFor('document.activeElement.value.includes("- 任务\\n- \\n![截图]")', 'list continuation before a picture')
  check(await app.evaluate(samePicture), 'continuing a list above an image preserves the same element')

  // The planner uses the same vault as the diary but its own encrypted file.
  await app.evaluate('void (location.hash = "view=todo")')
  await app.waitFor('!!document.querySelector(".fl-todo")', 'the task planner')
  await app.clickLabel('四象限')
  await app.clickLabel('新建任务')
  check(await app.evaluate('document.activeElement.matches(".fl-todo-add textarea")'), 'quadrant add focuses the shared composer')
  await app.replaceText('.fl-todo-add textarea', '明天下午3点 和客户开会 P1\n每月最后一天 整理账单')
  await app.evaluate('document.activeElement.dispatchEvent(new KeyboardEvent("keydown", {key:"Enter",isComposing:true,bubbles:true}))')
  check(await app.evaluate('document.activeElement.value.includes("整理账单")'), 'Chinese IME confirmation never submits a task')
  await press('Enter')
  await app.waitFor('document.querySelectorAll(".fl-quad-item").length === 2', 'two tasks created by one paste')
  check(await app.evaluate('document.querySelector(".fl-quadrants").innerText.includes("15:00")'), 'smart capture keeps the parsed time')
  await app.clickLabel('安排到今天「和客户开会」')
  await app.clickLabel('今天')
  check(await app.evaluate('document.querySelector(".fl-todo-text")?.textContent === "和客户开会"'), 'a planned task is visible today')
  await app.clickLabel('完成「和客户开会」')
  await app.clickLabel('已完成')
  await app.clickLabel('删除「和客户开会」')
  await app.clickLabel('确认删除「和客户开会」及其子任务')
  await app.evaluate('document.querySelector(".fl-todo-modes [aria-label=回收站]").click()')
  await app.waitFor('!!document.querySelector(".fl-task-trash")', 'a recoverable task')
  await app.clickLabel('恢复')
  await app.clickLabel('已完成')
  check(await app.evaluate('!!document.querySelector(".fl-todo-done .fl-todo-text")'), 'restoring a deleted task preserves completion')
  check(await app.evaluate('document.querySelector(".fl-todo").scrollWidth <= document.querySelector(".fl-todo").clientWidth + 1'),
    'the planner fits the viewport')
  await app.waitFor('window.__flomoWrites.some(w => w.path === "todo.json")', 'encrypted task save')
  check(await app.evaluate('window.__flomoWrites.filter(w => w.path === "todo.json").every(w => { const doc = JSON.parse(atob(JSON.parse(w.body).content)); return doc.v === 1 && !!doc.ct && !!doc.iv })'),
    'the task document uses the encrypted envelope')
} catch (error) {
  failures += 1
  console.log(`  FAIL  the run threw: ${error instanceof Error ? error.message : String(error)}`)
} finally {
  app.close()
}

console.log('')
if (failures > 0) {
  console.log(`${failures} check(s) failed`)
  process.exit(1)
}
console.log('all interaction checks passed')
