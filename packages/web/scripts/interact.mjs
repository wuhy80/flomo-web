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

const longCode = Array.from({ length: 15 }, (_, i) => 'console.log(' + i + ')').join('\n')
const wideMath = '123456789+'.repeat(15) + '42'
const leapDay = '2004-02-29T12:00:00.000Z'
const app = await openApp(url, { width, height, data: await fixture(354, [{
  id: 'leap-day', content: '第355篇\n下午去了闰日图书馆\n~~~js\n' + longCode +
    '\n~~~\n$$' + wideMath + '$$\n$' + '123456789+'.repeat(8) + '42$\n![图示](2004-02-29/missing.jpg)\n#日记/2004/02/29',
  createdAt: leapDay, updatedAt: leapDay, editorMode: 'markdown',
}, {
  id: 'wiki-source', content: '引用来源\n\n精确引用的段落内容 ^feature-block\n另一段不应嵌入的文字',
  createdAt: '2004-02-28T10:00:00.000Z', updatedAt: '2004-02-28T10:00:00.000Z',
}, {
  id: 'wiki-embed', content: '嵌入验收\n\n![[memo:wiki-source#^feature-block|引用的段落]]',
  createdAt: '2004-02-27T10:00:00.000Z', updatedAt: '2004-02-27T10:00:00.000Z',
}, {
  id: 'direct-card', content: '单击直接编辑测试文字用于拖选复制',
  createdAt: '2004-02-26T10:00:00.000Z', updatedAt: '2004-02-26T10:00:00.000Z',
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
  const shownCode = () => app.evaluate('document.querySelector(".fl-memo .fl-code code")?.textContent')
  const preview = longCode.split('\n').slice(0, 12).join('\n')
  check(await shownCode() === preview, 'the feed previews the first 12 code lines')
  await app.evaluate(`Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
    writeText: async text => { window.__copiedCode = text },
  } })`)
  await app.evaluate('document.querySelector(".fl-memo [aria-label=复制代码]").click()')
  check(await app.evaluate('window.__copiedCode') === longCode, 'copy includes hidden code lines')
  await app.evaluate('delete navigator.clipboard')
  await app.evaluate('document.querySelector(".fl-memo .fl-code-expand").click()')
  check(await shownCode() === longCode, 'expanding the preview shows all code')
  await app.evaluate('document.querySelector(".fl-memo .fl-code-expand").click()')
  check(await shownCode() === preview, 'the code preview collapses again')
  await app.clickInMemo('第355篇', '分享长图')
  await app.waitFor('!!document.querySelector(".fl-export[open] .fl-button-primary:enabled")', 'PNG generation')
  check(await app.evaluate('document.querySelector(".fl-export .fl-code code").textContent') === longCode,
    'single-note export uses full code even when the feed preview is collapsed')
  check(await app.evaluate(`(() => {
    const formula = document.querySelector('.fl-export-sheet .fl-block-preview')
    return formula?.dataset.exportFallback === ${JSON.stringify(wideMath)} && formula.scrollWidth <= formula.clientWidth + 1
  })()`), 'an oversized formula wraps as complete TeX on narrow exports')
  check(await app.evaluate(`document.querySelector('.fl-export-info').textContent.includes('1 张图片无法读取') &&
    document.querySelector('.fl-export-sheet .fl-media-failed')?.textContent === '图示'`),
    'the export warns about missing attachments and retains their alternative text')
  check(await app.evaluate('document.querySelector(".fl-export").scrollWidth <= innerWidth'),
    'the export controls fit the viewport')
  await app.evaluate(`Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
    write: async ([item]) => {
      const png = await item.getType('image/png')
      const bitmap = await createImageBitmap(png)
      const canvas = document.createElement('canvas')
      canvas.width = bitmap.width
      canvas.height = bitmap.height
      const ctx = canvas.getContext('2d')
      ctx.drawImage(bitmap, 0, 0)
      window.__longImage = [png.type, bitmap.width, bitmap.height,
        ctx.getImageData(0, 0, bitmap.width, bitmap.height).data.some(value => value < 90)]
      bitmap.close()
    },
  } })`)
  await app.clickLabel('复制长图')
  await app.waitFor('!!window.__longImage', 'a decoded export')
  check(await app.evaluate('__longImage[0] === "image/png" && __longImage[1] === 840 && __longImage[2] > 400 && __longImage[3]'),
    'the phone-size PNG is 840 pixels wide with visible text')
  await app.evaluate(`(() => {
    const width = document.querySelector('.fl-export select')
    width.value = '720'
    width.dispatchEvent(new Event('change', { bubbles: true }))
    document.querySelectorAll('.fl-export-options input').forEach(el => el.click())
    delete window.__longImage
  })()`)
  await app.waitFor('!!document.querySelector(".fl-export .fl-button-primary:enabled")', 'a wide PNG')
  await app.clickLabel('复制长图')
  await app.waitFor('!!window.__longImage', 'a wide copy')
  check(await app.evaluate('__longImage[1] === 1440 && !document.querySelector(".fl-export-stamp")'),
    'wide exports honor the brand and date settings')
  check(await app.evaluate(`(() => {
    const formula = document.querySelector('.fl-export-sheet .fl-inline-math')
    return !!formula?.querySelector('math') && !formula.dataset.exportFallback && formula.scrollWidth <= formula.clientWidth + 1
  })()`), 'switching to a wider PNG remeasures and renders inline math')
  await app.evaluate('delete navigator.clipboard')
  await app.clickLabel('PDF')
  await app.waitFor('!!document.querySelector(".fl-export-print") && !!document.querySelector(".fl-export .fl-button-primary:enabled")', 'the print frame')
  const printText = await app.evaluate('document.querySelector(".fl-export-print").contentDocument.body.innerText')
  check(printText.includes(longCode) && printText.includes(wideMath) && !/复制|展开剩余|正在加载|全部笔记/.test(printText),
    'the print document excludes controls but keeps every code line')
  await app.evaluate('document.querySelector(".fl-export-print").contentWindow.print = () => { window.__printRequested = true }')
  await app.clickLabel('打印 / 另存为 PDF')
  check(await app.evaluate('window.__printRequested === true'), 'the print action targets the note frame only')
  await app.clickLabel('关闭导出')
  check(await app.evaluate('!document.querySelector(".fl-export")') && await shownCode() === preview,
    'closing the export removes its temporary document and preserves the original card')
  await app.clearText('.fl-search input')
  await app.waitFor('document.querySelector(".fl-pagination") !== null', 'pagination to return')
  check(!await app.evaluate('location.hash.includes("page=")'), 'clearing search returns to page one')

  // Exercise the actual focused field. Refocusing before each key would mask
  // both the toolbar losing the caret and Tab moving to the file picker.
  const press = async (key, modifiers = 0) => {
    const codes = { Tab: 9, Enter: 13, F2: 113, Escape: 27, ArrowLeft: 37, ArrowUp: 38, ArrowDown: 40, ArrowRight: 39, i: 73, b: 66, s: 83, f: 70 }
    const event = { key, code: key.length === 1 && /[a-z]/.test(key) ? 'Key' + key.toUpperCase() : key, windowsVirtualKeyCode: codes[key], modifiers }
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
  await app.evaluate(`(() => {
    const el = document.activeElement
    el.select()
    const data = new DataTransfer()
    const fence = String.fromCharCode(96).repeat(3)
    data.setData('text/html', '<pre>' + fence + 'js\\nabc  \\n' + fence + '</pre>')
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
  })()`)
  await expectEditor('````\n```js\nabc  \n```\n````', 'pasted code keeps inner fences and trailing spaces')
  await app.evaluate(`(() => {
    const el = document.activeElement
    el.select()
    const data = new DataTransfer()
    data.setData('text/html', '<p><code>a&#96;b</code> <a href="#说明">查看</a></p><h2>说明</h2>')
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
  })()`)
  await expectEditor('``a`b`` [查看](#说明)\n\n## 说明', 'pasted inline code and local anchors preserve literal ticks and destinations')
  const rich = '> [!QUESTION]- 问题\n> 记得复盘\n**项目重构** 和 ==性能优化==，参见 [[春季计划#进度|最新进度]]'
  await app.replaceText('.fl-composer textarea', rich)
  const at = rich.indexOf('项目')
  await app.evaluate(`document.activeElement.setSelectionRange(${at + 2}, ${at + 2})`)
  await app.waitFor('document.querySelector(".fl-md-inline mark")?.textContent === "性能优化"', 'inactive emphasis in the current row')
  check(await app.evaluate('document.querySelector(".fl-md-inline")?.textContent === "**项目重构** 和 性能优化，参见 最新进度"'),
    'only the active inline mark exposes its source')
  // Drag back across a formatted run. Revealing its delimiters before mouseup
  // would displace the text and move the anchor away from the original word.
  const bounds = await app.evaluate('document.querySelector(".fl-md-inline mark").getClientRects()[0].toJSON()')
  const mouse = (type, x) => app.cdp.send('Input.dispatchMouseEvent', {
    type, x, y: bounds.top + bounds.height / 2, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1,
  })
  await mouse('mousePressed', bounds.right - 3)
  await mouse('mouseMoved', bounds.left + bounds.width / 2)
  await mouse('mouseMoved', bounds.left + 3)
  await mouse('mouseReleased', bounds.left + 3)
  check(await app.evaluate('document.activeElement.selectionDirection === "backward" && document.getSelection().toString() === "性能优化"'),
    'backward dragging selects the visible text without including delimiters')
  await app.evaluate(`document.activeElement.setSelectionRange(${at + 2}, ${at + 2})`)
  const alert = '.fl-md-live [data-alert=QUESTION]'
  check(await app.evaluate(`!document.querySelector("${alert}").textContent.includes('记得复盘')`), 'collapsed alert hides its body')
  await app.evaluate(`document.querySelector("${alert} button").click()`)
  await app.waitFor(`document.querySelector("${alert}").textContent.includes('记得复盘')`, 'opening an alert')
  await expectEditor(rich, 'opening an alert keeps the Markdown intact')
  await app.evaluate(`document.activeElement.setSelectionRange(${at}, ${at + 4})`)
  await app.waitFor('document.querySelector(".fl-md-selection [aria-label=加粗]")?.getAttribute("aria-pressed") === "true"',
    'the selection toolbar reflects bold text')
  check(await app.evaluate('document.querySelector(".fl-md-selection").getBoundingClientRect().right <= innerWidth'),
    'the selection toolbar fits the viewport')
  await app.evaluate('document.querySelector(".fl-md-selection [aria-label=加粗]").click()')
  await expectEditor(rich.replace('**项目重构**', '项目重构'), 'the selection toolbar toggles formatting without losing the alias')
  await app.replaceText('.fl-composer textarea', '这句话')
  await app.evaluate('document.querySelector(".fl-composer [title=文字格式]").click()')
  await app.clickLabel('插入脚注')
  await expectEditor('这句话[^1]\n\n[^1]: ', 'the format menu appends a definition and keeps the selected sentence')
  const annotated = '增长 $x^2$ 与 $\\frac{1}{2}$。[^注]\n另一处引用[^注]，单价 $5 和 $10。\n\n[^注]: **同一说明**\n末行'
  await app.replaceText('.fl-composer textarea', annotated)
  await app.waitFor('document.querySelectorAll(".fl-md-live .fl-inline-math math").length === 2', 'inline formulas to render')
  check(await app.evaluate('!!document.querySelector(".fl-md-live math mfrac")'), 'inline formulas keep fractions and prices distinct')
  await app.clickLabel('编辑脚注 注')
  check(await app.evaluate('document.activeElement.selectionStart') === annotated.indexOf('**同一说明'),
    'an in-place reference moves to the definition in source')
  await app.clickLabel('实时预览')
  await app.waitFor('document.querySelectorAll(".fl-md-preview [data-fn]").length === 2', 'shared footnote references')
  await app.evaluate('document.querySelectorAll(".fl-md-preview [data-fn]")[1].click()')
  check(await app.evaluate('document.activeElement.querySelector("strong")?.textContent === "同一说明"'),
    'a numbered footnote focuses its formatted text')
  await app.clickLabel('返回脚注 1 的引用')
  check(await app.evaluate('document.activeElement === document.querySelectorAll(".fl-md-preview [data-fn]")[1]'),
    'a footnote returns to the specific reference that opened it')
  await app.clickLabel('实时预览')
  await expectEditor(annotated, 'footnote navigation and inline formulas preserve the source')

  const combined = [
    '[定位](#项目-progress) [文档](./docs.md#项目) [缺失](#无此标题)', '# 计划', '## **项目** Progress',
    '> [!TIP] 参考', '> ~~~text', '> #样例 [[说明]]', '> [!NOTE]', '> ~~~', '> $$x^2$$',
    '名称 | 取值', '--- | ---', '``a`|b`` | **加粗 *斜体* 继续**[^注]',
    '$$', '\\frac{1}{2}', '$$', '[^注]: 说明', '    **第二行**', '尾行',
  ].join('\n')
  const originalHash = await app.evaluate('location.hash')
  await app.replaceText('.fl-composer textarea', combined)
  await app.waitFor('!!document.querySelector(".fl-md-live button.fl-md-a")', 'a local fragment destination')
  await app.evaluate('document.querySelector(".fl-md-live .fl-fold").click()')
  await app.waitFor('!document.querySelector(".fl-md-live h2")', 'a collapsed fragment destination')
  await app.evaluate('document.querySelector(".fl-md-live button.fl-md-a").click()')
  await app.waitFor('document.querySelector(".fl-md-live .fl-fold")?.getAttribute("aria-expanded") === "true"', 'the target section to unfold')
  check(await app.evaluate('document.activeElement.selectionStart') === combined.indexOf('## **项目**'),
    'an in-place fragment unfolds and jumps to its own heading')
  await app.clickLabel('实时预览')
  // Preview renderers mount lazily, including inside the scrollable mobile pane.
  for (const i of [0, 1]) {
    const formula = 'document.querySelectorAll(".fl-md-preview .fl-block-preview")[' + i + ']'
    await app.waitFor('!!' + formula, 'display formula ' + i)
    await app.evaluate(formula + '.parentElement.scrollIntoView({ block: "center" })')
    await app.waitFor('!!' + formula + '.querySelector("math")', 'visible display formula ' + i)
  }
  check(await app.evaluate('!!document.querySelector(".fl-md-preview .fl-quote math msup") && !!document.querySelector(".fl-md-preview .fl-block-preview math mfrac")'),
    'quoted and multiline display formulas render as MathML')
  check(await app.evaluate('document.querySelector(".fl-md-preview .fl-quote .fl-code code")?.textContent') === '#样例 [[说明]]\n[!NOTE]',
    'quoted code keeps literal tags, wiki syntax and callout markers')
  check(await app.evaluate('document.querySelector(".fl-md-preview .fl-footnote strong")?.textContent === "第二行"'),
    'an indented continuation belongs to the same footnote')
  check(await app.evaluate('document.querySelectorAll(".fl-md-preview td").length === 2 && document.querySelector(".fl-md-preview td code")?.textContent === "a`|b" && document.querySelector(".fl-md-preview td strong em")?.textContent === "斜体"'),
    'a borderless table renders nested styles and literal pipes in code')
  check(await app.evaluate('document.querySelectorAll(".fl-md-preview button.fl-md-a").length === 1 && !document.querySelector(".fl-md-preview a, .fl-md-preview .fl-memo-tag")'),
    'relative files and missing targets never open another page or create tags')
  await app.evaluate('document.querySelector(".fl-md-preview button.fl-md-a").click()')
  check(await app.evaluate('document.activeElement.dataset.heading') === '项目 Progress' && await app.evaluate('location.hash') === originalHash,
    'preview anchors focus the rendered heading and leave the application route intact')
  await app.clickLabel('实时预览')
  await expectEditor(combined, 'navigating between Markdown blocks keeps all source delimiters')
  await app.evaluate(`document.querySelector(".fl-md-live td").dispatchEvent(
    new MouseEvent("click", { bubbles: true, shiftKey: true }))`)
  await app.waitFor('document.activeElement.matches(".fl-inline-cell")', 'a quick edit in the borderless table')
  await app.replaceText('.fl-inline-cell', '文本')
  await press('Enter')
  await expectEditor(combined.replace('``a`|b``', '文本'), 'quick editing keeps omitted borders and untouched Markdown')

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
  await app.evaluate('document.querySelector(".fl-md-live [aria-label=自动换行]").click()')
  check(await app.evaluate('getComputedStyle(document.querySelector(".fl-md-live .fl-code")).whiteSpace === "pre-wrap"'),
    'automatic wrapping applies to the editor preview')
  await expectEditor('```js\nconst count = 42\n```\n尾行', 'wrapping preserves code and editor focus')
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
  await app.clickLabel('源码')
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
  await press('Tab', 8)
  await expectEditor('周四', 'Shift+Tab selects the previous table cell')
  await press('Tab')
  await expectEditor('散步', 'Tab selects the next table cell')
  await press('Enter', 8)
  await expectEditor('活动', 'Shift+Enter moves to the column header')
  await press('F2')
  check(await app.evaluate('document.activeElement.getAttribute("aria-label") === "按第 2 列排序"'),
    'keyboard users can still reach column controls')
  await press('Tab', 8)
  await expectEditor('活动', 'Shift+Tab returns from sorting to the header')
  await press('Tab')
  await expectEditor('周四', 'Tab wraps to the first cell of the next row')
  await press('Tab', 8)
  await expectEditor('活动', 'Shift+Tab wraps to the last cell of the previous row')
  await press('Enter')
  await expectEditor('散步', 'Enter moves down in the same column')
  await app.replaceText('.fl-table-cell:focus', '阅读')
  await app.clickLabel('替换表格')
  check(await app.evaluate('document.activeElement.value.includes("阅读") && document.activeElement.value.endsWith("\\n明天")'),
    'editing a table preserves surrounding source')
  await app.evaluate('document.execCommand("undo")')
  await expectEditor('| 日期 | 活动 |\n| --- | --- |\n| 周四 | 散步 |\n明天', 'one undo restores the previous table')

  // Closing a browser dialog may reset focus to the beginning of the source.
  // Both cancelling and applying must use the selection we opened with.
  await app.replaceText('.fl-composer textarea', '前文选区后文')
  await app.evaluate('document.activeElement.setSelectionRange(2, 4)')
  await app.clickLabel('插入或编辑表格')
  await press('Escape')
  check(await app.evaluate('document.activeElement.value?.slice(document.activeElement.selectionStart, document.activeElement.selectionEnd) === "选区"'),
    'cancelling a table restores the original selection')
  await app.clickLabel('插入或编辑表格')
  await app.replaceText('.fl-table-cell:focus', '标题')
  await press('Enter', 2)
  check(await app.evaluate('document.activeElement.value?.startsWith("前文\\n| 标题") && document.activeElement.value.endsWith("|\\n后文")'),
    'Ctrl+Enter inserts a table at the original selection and keeps surrounding text')

  // Open a cell beyond both edges of the visible grid. The table, not the
  // surrounding dialog, should scroll as the keyboard moves around it.
  const wideTable = [
    Array.from({ length: 12 }, (_, i) => '列' + (i + 1)),
    Array(12).fill('---'),
    ...Array.from({ length: 36 }, (_, i) => Array.from({ length: 12 }, (_, j) => (i + 1) + '-' + (j + 1))),
  ].map(row => '| ' + row.join(' | ') + ' |').join('\n') + '\n尾行'
  await app.replaceText('.fl-composer textarea', wideTable)
  await app.waitFor('document.querySelector(".fl-md-live tr:last-child td:last-child")?.textContent === "36-12"', 'a wide table')
  await app.evaluate('document.querySelector(".fl-md-live tr:last-child td:last-child").click()')
  await app.waitFor('document.activeElement.value === "36-12"', 'the last cell to receive focus')
  const visibleGrid = () => app.evaluate(`(() => {
    const rect = selector => document.querySelector(selector).getBoundingClientRect()
    const grid = rect('.fl-grid-scroll')
    const header = rect('.fl-table-grid thead')
    const cell = document.activeElement.getBoundingClientRect()
    const footer = rect('.fl-table-foot')
    const actions = rect('.fl-table-actions')
    return Math.abs(header.top - grid.top) < 2 && cell.top >= header.bottom - 1 && cell.bottom <= grid.bottom + 1
      && cell.left >= grid.left - 1 && cell.right <= grid.right + 1 && footer.top >= grid.bottom
      && footer.bottom <= innerHeight && actions.right <= innerWidth && actions.left >= rect('.fl-table-adds').right
  })()`)
  check(await visibleGrid(), 'the header, focused cell and actions stay visible after scrolling both axes')
  const tableSize = () => app.evaluate(`(() => {
    const box = document.querySelector('.fl-table-modal').getBoundingClientRect()
    return [box.width, box.height]
  })()`)
  const [tableWidth, tableHeight] = await tableSize()
  await app.replaceText('.fl-table-cell:focus', '未保存的修改')
  if (width <= 720 || height <= 480) {
    check(tableWidth === width && tableHeight === height, 'the table uses the entire mobile viewport')
  } else {
    check(tableWidth > Math.min(900, width * 0.9), 'wide tables use the available desktop space')
    await app.clickLabel('最大化')
    const [fullWidth, fullHeight] = await tableSize()
    check(fullWidth === width && fullHeight === height && await visibleGrid(), 'maximizing fits the viewport')
    await app.clickLabel('还原')
    check((await tableSize())[0] === tableWidth && await visibleGrid(), 'restoring keeps the edited cell visible')
    await expectEditor('未保存的修改', 'resizing preserves focus and the draft value')
  }
  await press('Enter')
  await app.waitFor('document.activeElement.getAttribute("aria-label") === "第 37 行第 12 列"', 'a new row at the bottom')
  check(await visibleGrid(), 'the new row scrolls into view above the fixed actions')
  await press('Escape')
  check(await app.evaluate('document.activeElement.value') === wideTable, 'Escape returns focus to the unchanged source')

  const pictureUrl = new URL('apple-touch-icon.png', url).href
  const pictures = ['图一', '图二', '图三'].map(alt => '![' + alt + '](' + pictureUrl + ')').join('\n')
  const photos = '相册\n' + pictures + '\n末行'
  await app.replaceText('.fl-composer textarea', photos)
  await app.waitFor('!!document.querySelector("[aria-label=图片画廊]")', 'a run of standalone pictures')
  check(!await app.evaluate('!!document.querySelector(".fl-md-live .fl-gallery")'), 'regular image lines stay separate by default')
  await app.clickLabel('图片画廊')
  await app.clickLabel('组合为画廊')
  await app.waitFor('document.querySelectorAll(".fl-md-live .fl-gallery img").length === 3', 'a three-image gallery')
  await app.clickLabel('图片画廊')
  await app.clickLabel('3 列')
  await app.clickLabel('宽松')
  await app.clickLabel('保存设置')
  const grouped = photos.replace(pictures, '<!--flomo-gallery:3:12-->\n' + pictures + '\n<!--/flomo-gallery-->')
  check(await app.evaluate('document.querySelector(".fl-composer textarea").value') === grouped,
    'column and gap settings preserve the image references in source order')
  await app.clickLabel('实时预览')
  await app.waitFor('document.querySelector(".fl-md-preview .fl-gallery img")?.naturalWidth > 0', 'the photo preview')
  check(await app.evaluate('getComputedStyle(document.querySelector(".fl-md-preview .fl-gallery")).gridTemplateColumns.split(" ").length === 3'),
    'the preview displays the chosen gallery column count')
  await app.evaluate('document.querySelectorAll(".fl-md-preview .fl-gallery img")[1].click()')
  await app.waitFor('document.querySelector(".fl-lightbox-nav span")?.textContent === "2 / 3"', 'the selected occurrence')
  await press('ArrowRight')
  await app.waitFor('document.querySelector(".fl-lightbox-stage img")?.alt === "图三"', 'keyboard photo navigation')
  await app.clickLabel('原始尺寸')
  check(await app.evaluate('document.querySelector(".fl-lightbox").dataset.natural === "true"'),
    'the viewer can show the original image size')
  await app.clickLabel('下一张')
  check(await app.evaluate('document.querySelector(".fl-lightbox-stage img")?.alt === "图一" && document.querySelector(".fl-lightbox").dataset.natural === "false"'),
    'gallery navigation wraps and resets magnification')
  await app.evaluate(`(() => {
    const stage = document.querySelector('.fl-lightbox-stage')
    for (const [type, clientX] of [['pointerdown', 220], ['pointerup', 60]]) {
      stage.dispatchEvent(new PointerEvent(type, {pointerId: 5, isPrimary: true, pointerType: 'touch', bubbles: true, clientX, clientY: 100}))
    }
  })()`)
  check(await app.evaluate('document.querySelector(".fl-lightbox-stage img")?.alt === "图二"'), 'horizontal swiping advances a photo')
  await press('Escape')
  await app.waitFor('!document.querySelector(".fl-lightbox")', 'closing the viewer')
  await app.clickLabel('实时预览')
  await app.clickLabel('图片画廊')
  await app.clickLabel('解散画廊')
  check(await app.evaluate('document.querySelector(".fl-composer textarea").value') === photos, 'ungrouping restores exact image lines')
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
  await app.waitFor('document.querySelector(".fl-draft-status")?.textContent === "输入已自动备份"', 'encrypted backup')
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
  check(after === before && await app.evaluate('document.querySelector(".fl-page-range").textContent.includes("共 369 条")'),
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
  await app.clickLabel('设置')
  await app.waitFor('!!document.querySelector(".fl-edit-settings")', 'memo height settings')
  await app.evaluate('document.querySelector(".fl-edit-settings button").click()')
  await app.clickLabel('全部')
  await app.clickInMemo(MARKER, '编辑')
  const editorRows = () => app.evaluate(`(() => {
    const panel = document.querySelector('.fl-memo-edit .fl-md-live, .fl-memo-edit .fl-md-plain textarea')
    const css = getComputedStyle(panel)
    return Math.round((panel.clientHeight - parseFloat(css.paddingTop) - parseFloat(css.paddingBottom)) / parseFloat(css.lineHeight))
  })()`)
  check(await editorRows() === 4, 'a single-line memo opens with three extra lines')
  await app.replaceText('.fl-memo-edit textarea', Array(24).fill('正文').join('\n'))
  check(await editorRows() === 27, 'a 24-line note still gets all three spare lines')
  await app.replaceText('.fl-memo-edit textarea', Array(50).fill('正文').join('\n'))
  check(await editorRows() === 28 && await app.evaluate(`(() => {
    const panel = document.querySelector('.fl-memo-edit .fl-md-live')
    return panel.scrollHeight > panel.clientHeight
  })()`), 'long memos scroll at the configured height')
  const toggleLive = () => app.evaluate(`document.querySelector('.fl-memo-edit [aria-label="' + (document.querySelector('.fl-memo-edit .fl-md-live') ? '源码' : '原位预览') + '"]').click()`)
  await toggleLive()
  await app.replaceText('.fl-memo-edit textarea', '一\n二')
  check(await editorRows() === 5, 'full source shrinks with the draft and keeps the same spare lines')
  await toggleLive()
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

  await app.clickLabel('设置')
  await app.replaceText('.fl-edit-settings label:first-child input', '12')
  await app.replaceText('.fl-edit-settings label:last-child input', '2')
  await app.clickLabel('全部')
  await app.clickInMemo(EDITED, '编辑')
  check(await editorRows() === 3, 'custom trailing space applies on the next edit')
  await app.replaceText('.fl-memo-edit textarea', Array(26).fill('正文').join('\n'))
  check(await editorRows() === 14, 'custom content and spare line limits apply together')
  await app.evaluate('document.querySelector(".fl-memo-edit-actions .fl-button-ghost").click()')
  await app.waitFor('!!document.querySelector(".fl-edit-dialog[open]")', 'a dirty draft prompts before exit')
  await app.clickLabel('放弃修改')
  await app.clickLabel('设置')
  await app.evaluate('document.querySelector(".fl-edit-settings button").click()')
  await app.clickLabel('全部')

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
  // The saved diary can be beyond the lazy-load margin on narrow screens.
  await app.waitFor('!!document.querySelector(".fl-memo-body .fl-task .fl-outline-image")', 'saved image tile')
  await app.evaluate('document.querySelector(".fl-memo-body .fl-task .fl-outline-image").scrollIntoView({block:"center"})')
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

  await app.evaluate('void (location.hash = "view=settings")')
  await app.waitFor('!!document.querySelector(".fl-key-grid")', 'Markdown shortcut settings')
  await app.clickLabel('设置加粗快捷键')
  await press('i', 2)
  check(await app.evaluate('document.querySelector(".fl-key-settings [role=status]").innerText.includes("斜体")'),
    'a conflicting shortcut is rejected')
  await press('b', 10)
  await app.waitFor('document.querySelector(".fl-key-settings [role=status]").innerText.includes("已保存")', 'stored key bindings')
  await app.evaluate('void (location.hash = "view=all")')
  await app.replaceText('.fl-composer textarea', '新键位')
  await app.evaluate('document.activeElement.select()')
  await press('b', 2)
  await expectEditor('新键位', 'reassigning bold disables the old key')
  await press('b', 10)
  await expectEditor('**新键位**', 'the new key applies after opening a different editor')
  await app.clearText('.fl-composer textarea')
  await app.evaluate('void (location.hash = "view=settings")')
  await app.waitFor('!!document.querySelector(".fl-key-grid")', 'reopened shortcut settings')
  await app.clickLabel('恢复默认快捷键')
  check(await app.evaluate('document.querySelector("[aria-label=设置加粗快捷键]").textContent.endsWith("+B") && !document.querySelector("[aria-label=设置加粗快捷键]").textContent.includes("Shift")'),
    'restoring shortcuts recovers the default key')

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

  await app.clickLabel('版本更新')
  await app.waitFor('!!document.querySelector(".fl-releases details[open]")', 'release history')
  check(await app.evaluate(`(() => {
    const days = [...document.querySelectorAll('.fl-releases time')].map(el => el.dateTime)
    return location.hash.includes('view=updates') && days.length > 1 &&
      days.every((day, i) => i === 0 || days[i - 1] > day) &&
      document.querySelectorAll('.fl-releases details[open]').length === 1 &&
      !!document.querySelector('.fl-releases details[open] .fl-release-current')
  })()`), 'release notes show one version per day, latest first and expanded')
  await app.evaluate('document.querySelectorAll(".fl-releases summary")[1].click()')
  check(await app.evaluate('document.querySelectorAll(".fl-releases details[open]").length === 2'),
    'older release notes can be expanded')
  await app.replaceText('.fl-search input', 'v2026.12.27')
  await app.waitFor('document.querySelectorAll(".fl-releases details").length === 1', 'version filter')
  check(await app.evaluate('document.querySelector(".fl-releases details[open] time")?.dateTime === "2026-12-27"'),
    'version search expands matching release notes')
  check(await app.evaluate('document.querySelector(".fl-releases").scrollWidth <= document.querySelector(".fl-releases").clientWidth + 1'),
    'release notes fit the viewport')

  // Explicit drafts live outside the automatic recovery slot and the synced feed.
  await app.clickLabel('全部')
  await app.waitFor('!!document.querySelector(".fl-save-draft")', 'draft action')
  await app.clearText('.fl-composer textarea')
  check(await app.evaluate('document.querySelector(".fl-save-draft").disabled'), 'empty drafts cannot be saved')
  for (let i = 1; i <= 8; i++) {
    await app.replaceText('.fl-composer textarea', '暂存标记' + i + ' #想法')
    if (i === 8) check(await app.evaluate('document.querySelector(".fl-draft-status")?.textContent.includes("删除最早")'),
      'the composer warns before the eighth draft replaces the oldest')
    await app.clickLabel('存为草稿')
    await app.waitFor('document.querySelector(".fl-composer textarea").value === ""', 'capture moved into drafts')
  }
  check(await app.evaluate('!JSON.stringify(localStorage).includes("暂存标记") && Object.keys(localStorage).filter(k => k.includes(":saved:")).length === 7'),
    'only seven encrypted saved drafts remain in the browser')
  await app.clickLabel('草稿')
  const savedBodies = '[...document.querySelectorAll(".fl-draft-card .fl-memo-body")].map(el => el.textContent)'
  check(await app.evaluate(savedBodies + '.map(t => t.slice(4, 5)).join("")') === '8765432',
    'the draft menu shows the seven most recent entries in order')
  check(await app.evaluate('document.querySelector(".fl-drafts").getBoundingClientRect().right <= innerWidth && [...document.querySelectorAll(".fl-draft-card")].every(el => el.scrollWidth <= el.clientWidth + 1)'),
    'draft actions fit the viewport')
  await app.clickLabel('继续编辑')
  check(await app.evaluate('document.querySelector(".fl-composer textarea").value') === '暂存标记8 #想法',
    'resuming a draft moves its content back into the composer')
  await app.clickLabel('存为草稿')
  await app.clickLabel('已存为草稿')
  await app.evaluate('window.__failFixtureWrites = true')
  await app.clickLabel('转为笔记')
  await app.waitFor('document.querySelector(".fl-drafts")?.innerText.includes("重试同步")', 'draft retry after failed upload')
  check(await app.evaluate(savedBodies + '.length') === 7, 'a failed upload leaves its draft visible')
  await app.evaluate('window.__failFixtureWrites = false')
  await app.clickLabel('重试同步')
  await app.waitFor(savedBodies + '.length === 6', 'confirmed draft to clear')
  await app.clickLabel('查看笔记')
  await app.waitFor('document.querySelector(".fl-memo-body")?.innerText.includes("暂存标记8")', 'converted note')
  await app.clickLabel('全部')
  await app.replaceText('.fl-search input', '暂存标记')
  await app.waitFor('document.querySelectorAll(".fl-memo").length === 1', 'only the converted draft in the feed')
  check((await app.memos())[0]?.includes('暂存标记8'), 'retrying a draft adds exactly one note')

await app.evaluate('void (location.hash = "view=all")')
  await app.waitFor('!!document.querySelector(".fl-search input")', 'the global note search')
  await app.clearText('.fl-search input')
  await app.typeInto('.fl-search input', '嵌入验收')
  await app.waitFor('document.querySelectorAll(".fl-memo").length === 1 && !!document.querySelector(".fl-embed")', 'a precise paragraph embed')
  check(await app.evaluate('document.querySelector(".fl-embed").textContent.includes("精确引用的段落内容") && !document.querySelector(".fl-embed").textContent.includes("另一段不应嵌入")'),
    'an exact block reference embeds only its anchored paragraph')
  await app.evaluate('document.querySelector(".fl-embed > button").click()')
  await app.waitFor('location.hash.includes("view=link")', 'opening the source from an embed')
  await app.evaluate('void (location.hash = "view=all")')
  await app.waitFor('!!document.querySelector(".fl-search input")', 'returning to the feed')
  await app.clearText('.fl-search input')
  await app.typeInto('.fl-search input', '单击直接编辑测试')
  await app.waitFor('document.querySelectorAll(".fl-memo").length === 1', 'the direct-edit test card')
  const selection = await app.evaluate(`(() => {
    const card = document.querySelector('[data-memo-id="direct-card"]')
    const walker = document.createTreeWalker(card.querySelector('.fl-memo-body'), NodeFilter.SHOW_TEXT)
    const text = walker.nextNode()
    if (!text) return null
    const point = offset => { const range = document.createRange(); range.setStart(text, offset); range.setEnd(text, offset + 4); const r = range.getBoundingClientRect(); return [r.left + 1, r.top + r.height / 2, r.right - 1] }
    return { start: point(0), end: point(8) }
  })()`)
  if (!selection) throw new Error('could not measure the direct-edit test text')
  await app.cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', x: selection.start[0], y: selection.start[1], clickCount: 1 })
  await app.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', button: 'left', buttons: 1, x: selection.end[2], y: selection.end[1] })
  await app.cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', x: selection.end[2], y: selection.end[1], clickCount: 1 })
  check(await app.evaluate('!!window.getSelection()?.toString() && !document.querySelector(".fl-memo-edit textarea")'),
    'drag selection stays available for copying without opening the editor')
  await app.evaluate('window.getSelection()?.removeAllRanges()')
  const point = await app.evaluate(`(() => {
    const card = document.querySelector('[data-memo-id="direct-card"]')
    const walker = document.createTreeWalker(card.querySelector('.fl-memo-body'), NodeFilter.SHOW_TEXT)
    const text = walker.nextNode(); const range = document.createRange(); range.setStart(text, 7); range.setEnd(text, 8)
    const r = range.getBoundingClientRect(); const x = r.left + r.width / 2; const y = r.top + r.height / 2
    return { x, y, target: document.elementFromPoint(x, y)?.outerHTML.slice(0, 100), line: card.querySelector('[data-source-line]')?.outerHTML.slice(0, 130) }
  })()`)
  for (const type of ['mousePressed', 'mouseReleased']) await app.cdp.send('Input.dispatchMouseEvent', {
    type, button: 'left', x: point.x, y: point.y, clickCount: 1,
  })
  await app.waitFor('!!document.querySelector(".fl-memo-edit textarea")', 'single-click editing')
  check(await app.evaluate('document.activeElement.selectionStart > 0 && document.activeElement.selectionStart < document.activeElement.value.length'),
    'a single click places the edit caret inside the corresponding text')
  await press('Escape')
  await app.waitFor('!document.querySelector(".fl-memo-edit textarea")', 'cancelling the direct edit')
  check(await app.evaluate('document.querySelector("[data-memo-id=direct-card]").innerText.includes("单击直接编辑测试文字")'),
    'cancelling a direct edit leaves the saved memo unchanged')

  const bodyField = '.fl-memo-edit textarea[aria-label="编辑 MEMO"]'
  const sample = '单击直接编辑测试文字\n## 第一章\n计划 one ONE\n### 小节\n继续写\n## 第二章\n回顾'
  await app.clickInMemo('单击直接编辑测试文字', '编辑')
  await app.replaceText(bodyField, sample)
  await press('Escape')
  await app.waitFor('!!document.querySelector(".fl-edit-dialog[open]")', 'dirty Escape asks what to do')
  await app.clickLabel('继续编辑')
  check(await app.evaluate('document.activeElement.value') === sample, 'continue editing preserves focus and text')
  await press('Escape')
  await app.clickLabel('保留草稿')
  await app.clickInMemo('单击直接编辑测试文字', '编辑')
  await app.waitFor('document.activeElement?.value?.includes("继续写")', 'reopening the card restores the kept draft')
  await press('s', 2)
  await app.waitFor('document.querySelector(".fl-memo-edit-bar [role=status]")?.textContent.includes("已保存")', 'Ctrl+S syncs the memo')
  check(await app.evaluate('document.activeElement.value') === sample, 'Ctrl+S keeps writing in place')
  await press('f', 2)
  await app.replaceText('.fl-memo-edit input[aria-label=查找本篇]', 'one')
  await app.waitFor('CSS.highlights.get("flomo-md-current")?.size === 1 && CSS.highlights.get("flomo-md-matches")?.size === 1', 'both matches highlighted')
  check(await app.evaluate('!!document.querySelector(".fl-memo-edit .fl-md-live h2") && !document.querySelector(".fl-memo-edit [data-find-highlights]")'), 'search keeps rendered headings in the live editor')
  await app.clickLabel('下一个匹配')
  check(await app.evaluate('[...CSS.highlights.get("flomo-md-current")][0].toString()') === 'ONE', 'advancing highlights the correct rendered match')
  await app.clickLabel('区分大小写')
  check(await app.evaluate('!CSS.highlights.has("flomo-md-matches") && [...CSS.highlights.get("flomo-md-current")][0].toString() === "one"'), 'case-sensitive search updates highlights')
  await app.clickLabel('关闭查找')
  await app.waitFor('!CSS.highlights.has("flomo-md-current") && !!document.querySelector(".fl-memo-edit .fl-md-live")', 'closing search removes the live highlights')
  const memoClick = async (label) => {
    const ok = await app.evaluate(`(() => {
      const button=[...document.querySelectorAll('.fl-memo-edit button')].find(b=>b.offsetWidth && (b.ariaLabel || b.textContent.trim()) === ${JSON.stringify(label)})
      if (!button) return false
      button.click(); return true
    })()`)
    if (!ok) throw Error('Cannot find visible memo button ' + label)
    await new Promise(done => setTimeout(done,150))
  }
  await memoClick('更多编辑选项')
  await memoClick('章节管理')
  await memoClick('折叠 第一章')
  check(await app.evaluate('!document.querySelector("[aria-label=\'编辑本节 小节\']")'), 'collapsing a chapter hides its nested headings')
  await memoClick('下移 第一章')
  check(await app.evaluate('document.activeElement.value') === '单击直接编辑测试文字\n## 第二章\n回顾\n## 第一章\n计划 one ONE\n### 小节\n继续写',
    'moving a chapter includes its nested section')
  await memoClick('章节管理')
  await memoClick('编辑本节 第二章')
  await app.replaceText('textarea[aria-label="本节 Markdown"]', '## 第二章\n新的回顾')
  await memoClick('应用到正文')
  check(await app.evaluate('document.activeElement.value.includes("新的回顾\\n## 第一章")'), 'editing a section preserves its neighbors')
  await memoClick('专注写作')
  await press('Escape')
  await app.waitFor('!!document.querySelector(".fl-memo[data-writing=false] .fl-memo-edit")', 'Escape exits focus before dismissing the draft')
  await memoClick('取消')
  await app.clickLabel('放弃修改')
  check(await app.evaluate('document.querySelector(".fl-memo-body").innerText.includes("计划 one ONE") && !document.querySelector(".fl-memo-body").innerText.includes("新的回顾")'),
    'discard leaves the last Ctrl+S revision intact')

  // Render enough wrapped lines to exercise estimated offscreen heights.
  await app.clickInMemo('单击直接编辑测试文字', '编辑')
  const chapters = Array.from({ length: 32 }, (_, i) => '## 第' + (i + 1) + '段标题\n' +
    ('长段落文字，用来检查窄屏自动换行后的目录跳转和高亮。'.repeat(2) + '\n').repeat(9) +
    '- [ ] 第' + (i + 1) + '项任务\n7. 说明\n\n> 简短引用\n')
  await app.replaceText(bodyField, '单击直接编辑测试文字\n- [ ] 复查\n' + chapters.join('\n'))
  await press('Enter', 2)
  await app.waitFor('!!document.querySelector(".fl-memo-chapters")', 'the long note to be saved')
  await app.evaluate('document.querySelector(".fl-memo-chapters").click()')
  await app.waitFor('!!document.querySelector(".fl-reading-outline")', 'the long note detail')
  await app.clickInMemo('单击直接编辑测试文字', '编辑')
  check(await app.evaluate(`(async () => {
    const panel = document.querySelector('.fl-memo-edit .fl-md-live')
    const field = panel.querySelector('textarea')
    const line = field.value.split('\\n').indexOf('- [ ] 第18项任务')
    const group = panel.querySelector('.fl-md-run[data-line="' + line + '"]')
    if (!group || group.childElementCount) return false
    const height = group.getBoundingClientRect().height
    panel.scrollTop = group.offsetTop
    for (let i = 0; i < 10; i++) await new Promise(requestAnimationFrame)
    const box = group.querySelector('.fl-task-box')
    if (!box || group.querySelector('ol')?.start !== 7 || !group.querySelector('.fl-quote') ||
      Math.abs(group.getBoundingClientRect().height - height) > 1) return false
    box.click()
    for (let i = 0; i < 3; i++) await new Promise(requestAnimationFrame)
    return field.value.split('\\n')[line] === '- [x] 第18项任务'
  })()`), 'offscreen lists and quotes retain height, numbering and task source positions')
  check(await app.evaluate(`(async () => {
    const panel = document.querySelector('.fl-memo-edit .fl-md-live')
    const group = panel.querySelector('.fl-md-spacer')?.parentElement
    if (!group || panel.querySelectorAll('.fl-md-row').length >= 200) return false
    const height = group.getBoundingClientRect().height
    panel.scrollTop = group.offsetTop
    for (let i = 0; i < 10; i++) await new Promise(requestAnimationFrame)
    const first = group.querySelector('.fl-md-row')
    if (!first || Math.abs(group.getBoundingClientRect().height - height) > 1) return false
    const field = panel.querySelector('textarea')
    const at = field.value.split('\\n').slice(0, Number(first.dataset.line)).join('\\n').length + 3
    field.focus({ preventScroll: true })
    field.setSelectionRange(at, at)
    field.dispatchEvent(new Event('select'))
    return true
  })()`), 'wrapped paragraphs mount near the viewport without changing group height')
  await app.cdp.send('Input.insertText', { text: '追加文字' })
  check(await app.evaluate(`(() => {
    const field = document.querySelector('.fl-memo-edit textarea')
    const count = document.querySelector('.fl-memo-edit .fl-edit-count')
    return field.value.includes('长段追加文字落文字') && parseInt(count.textContent) === field.value.replace(/\\s+/g, '').length
  })()`), 'typing in a newly mounted paragraph updates the exact source and count')
  await app.evaluate('document.querySelector(".fl-reading-outline button:nth-child(27)").click()')
  await app.waitFor('document.querySelector(".fl-reading-outline [aria-current=true]")?.innerText === "第27段标题"', 'the editor to follow the reading outline')
  await app.evaluate('new Promise(resolve => { let n = 12; const next = () => --n ? requestAnimationFrame(next) : resolve(true); next() })')
  check(await app.evaluate(`(() => {
    const clip = document.querySelector('.fl-md-clip[data-active=true]')
    const panel = clip.closest('.fl-md-live').getBoundingClientRect()
    const line = clip.getBoundingClientRect()
    const field = clip.querySelector('textarea')
    return field.selectionStart === field.value.indexOf('## 第27段标题') &&
      line.top >= panel.top && line.bottom <= panel.bottom && !document.querySelector('.fl-directory')
  })()`), 'a distant heading stays in view after offscreen rows wrap')
  await press('Enter', 2)
  await app.waitFor('!!document.querySelector(".fl-reading-body [data-heading]")', 'returning to reading')
  check(await app.evaluate(`(() => {
    const title = document.querySelector('[data-heading="第27段标题"]').getBoundingClientRect()
    return title.top > 0 && title.bottom < innerHeight &&
      document.querySelector('.fl-reading-outline [aria-current=true]')?.innerText === '第27段标题'
  })()`), 'saving returns to the same reading position and section')

  // A task toggled after keeping a draft creates an actual version conflict.
  await app.clickInMemo('单击直接编辑测试文字', '编辑')
  await app.replaceText(bodyField, '单击直接编辑测试文字\n我的草稿')
  await memoClick('取消')
  await app.clickLabel('保留草稿')
  await app.evaluate('document.querySelector(".fl-reading-body .fl-task-box").click()')
  await app.clickInMemo('单击直接编辑测试文字', '编辑')
  await memoClick('保存')
  await app.waitFor('!!document.querySelector(".fl-edit-dialog[open] .fl-version-diff")', 'compare the updated note before overwriting')
  await app.clickLabel('草稿另存为副本')
  check(await app.evaluate('document.querySelector(".fl-reading-body .fl-memo-body")?.innerText.includes("第27段标题")'),
    'saving a conflicting draft as a copy preserves the original')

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
