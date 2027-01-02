/** Run after pnpm build. Optional argument: another web dist directory. */
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { preview } from 'vite'
import { fixture, openApp } from './harness.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const { positionals, values } = parseArgs({ allowPositionals: true, options: {
  split: { type: 'boolean' }, mobile: { type: 'boolean' }, cpu: { type: 'string', default: '1' },
  scenario: { type: 'string', default: 'prose' },
} })
assert(['prose', 'references', 'list'].includes(values.scenario), '--scenario expects prose, references or list')
assert(positionals.length <= 1, 'Expected at most one dist folder')
const cpu = Number(values.cpu)
assert(Number.isFinite(cpu) && cpu >= 1, '--cpu must be a slowdown factor of at least 1')
const viewport = values.mobile ? { width: 420, height: 900 } : { width: 1280, height: 1000 }
const outDir = positionals[0] ? resolve(positionals[0]) : resolve(root, 'dist')
const html = await readFile(resolve(outDir, 'index.html'), 'utf8')
const entry = html.match(/src="\.\/assets\/(index-[^"]+\.js)"/)?.[1]
assert(entry, 'Run pnpm build before benchmarking')
const sizes = [10000, 50000, 100000]
const date = '2026-01-01T12:00:00.000Z'
const samples = 40

function note(size) {
  const paragraph = '清晨沿着河边散步，树影落在水面上。回到书桌前，把路上想到的问题逐一记下来。'.repeat(2)
  let content = ''
  for (let i = 1; content.length < size; i++) {
    if (values.scenario === 'list') {
      if (i === 1) content += '## 长文测试' + size + '\n'
      content += i + '. [ ] 书桌前整理**重要内容**\n'
      if (i % 8 === 0) content += '  - [ ] 核对分项\n'
      continue
    }
    content += '## 长文测试' + size + ' 第' + i + '节\n\n'
    if (values.scenario === 'references') content += '[结尾](#结尾) 和脚注[^a]\n\n'
    content += (paragraph + '\n\n').repeat(8)
    content += '- [ ] 检查下一节的**重要内容**\n- 补充说明\n\n> 留下待讨论的问题。\n\n'
  }
  const end = values.scenario === 'references' ? '\n\n## 结尾\n\n[^a]: 说明' : ''
  return { id: 'bench-' + size, content: content.slice(0, size - end.length) + end, tags: [], editorMode: 'markdown', createdAt: date, updatedAt: date }
}

const round = n => Math.round(n * 10) / 10
function percentile(times, p) {
  const sorted = times.slice().sort((a, b) => a - b)
  return round(sorted[Math.ceil(sorted.length * p) - 1])
}

// Runs in the page. Time from beforeinput to the input event bubbling past
// React, then to the task following the next animation frame (a paint proxy).
function prepare(caret) {
  const field = document.querySelector('.fl-memo-edit textarea')
  field.focus()
  field.setSelectionRange(caret, caret)
  field.dispatchEvent(new Event('select'))
  let start, sequence = 0
  const controller = new AbortController()
  const options = { signal: controller.signal }
  field.addEventListener('beforeinput', () => { start = performance.now() }, options)
  // Stop after this memo so the listener cannot retain detached editor nodes.
  window.stopSampling = () => controller.abort()
  window.addEventListener('input', event => {
    if (event.target !== field) return
    const sync = performance.now() - start
    const index = ++sequence
    window.sample = new Promise(done => requestAnimationFrame(() =>
      setTimeout(() => done({ index, sync, frame: performance.now() - start }), 0)))
  }, options)
  return new Promise(done => {
    let frames = 12
    const settle = () => --frames ? requestAnimationFrame(settle) : done(document.activeElement === field)
    requestAnimationFrame(settle)
  })
}

async function scrollTest() {
  const panel = document.querySelector('.fl-memo-edit .fl-md-live, .fl-memo-edit .fl-md-plain textarea')
  const frame = () => new Promise(resolve => requestAnimationFrame(resolve))
  panel.scrollTop = 0
  for (let i = 0; i < 10; i++) await frame()
  let last = await frame()
  const gaps = []
  for (let i = 1; i <= 90; i++) {
    panel.scrollTop = i * 80
    const now = await frame()
    gaps.push(now - last)
    last = now
  }
  return { gaps, distance: panel.scrollTop }
}

async function measure(app, memo) {
  const { evaluate, cdp, waitFor } = app
  const size = memo.content.length
  await evaluate('location.hash = "#view=focus:' + memo.id + '"')
  await waitFor('!!document.querySelector(".fl-reading-body [data-memo-id=' + memo.id + ']")', 'the note')
  await app.clickInMemo('长文测试' + size, '编辑')
  if (values.split) {
    await app.clickLabel('实时预览')
    await waitFor('!!document.querySelector(".fl-memo-edit .fl-md-preview")', 'split Markdown')
  } else {
    await waitFor('!!document.querySelector(".fl-memo-edit .fl-md-live textarea")', 'live Markdown')
  }
  const caret = memo.content.indexOf('书桌前', size / 2)
  assert(caret > 0)
  assert.equal(await evaluate('(' + prepare + ')(' + caret + ')'), true)
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpu })
  const input = []
  const text = '字'.repeat(samples + 5)
  for (const char of text) {
    await cdp.send('Input.insertText', { text: char })
    const result = await evaluate('window.sample')
    assert(Number.isFinite(result?.frame) && Number.isFinite(result.sync))
    assert.equal(result.index, input.length + 1)
    input.push(result)
  }
  await evaluate('window.stopSampling(); delete window.stopSampling')
  const expected = memo.content.slice(0, caret) + text + memo.content.slice(caret)
  assert.equal(await evaluate('document.activeElement.value === ' + JSON.stringify(expected)), true, 'typing lost text or caret')
  const measured = input.slice(5)
  const { gaps, distance } = await evaluate('(' + scrollTest + ')()')
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 })
  assert(distance >= 7000 && gaps.length === 90, 'editor did not scroll')
  await cdp.send('HeapProfiler.collectGarbage')
  const heap = await cdp.send('Runtime.getHeapUsage')
  const sync = measured.map(x => x.sync)
  const frame = measured.map(x => x.frame)
  return {
    size, syncP50ms: percentile(sync, .5), syncP95ms: percentile(sync, .95),
    frameP50ms: percentile(frame, .5), frameP95ms: percentile(frame, .95),
    scrollFps: round(gaps.length * 1000 / gaps.reduce((a, b) => a + b, 0)),
    scrollP95ms: percentile(gaps, .95), heapMiB: round(heap.usedSize / 2 ** 20),
    elements: await evaluate('document.querySelectorAll(".fl-memo-edit *").length'),
  }
}

async function checkSplit(app) {
  // A page boundary and its task offsets move when a newline is inserted above.
  const { evaluate, waitFor } = app
  const field = '.fl-memo-edit textarea'
  const prose = '分栏正文\n\n'.repeat(120)
  const source = '- [ ] 开头\n\n' + prose + '- [ ] 末段\n  - [ ] 子任务'
  const boxes = 'document.querySelectorAll(".fl-md-preview .fl-task-box")'
  await app.replaceText(field, source)
  await waitFor(boxes + '.length === 3', 'split tasks')
  const next = '新行\n' + source
  await app.replaceText(field, next)
  await waitFor('document.querySelector(".fl-md-preview").textContent.includes("新行")', 'inserted line')
  await evaluate(boxes + '[2].click()')
  const expected = next.replace('[ ] 子任务', '[x] 子任务')
  await waitFor('document.querySelector(".fl-memo-edit textarea").value === ' + JSON.stringify(expected), 'task after a shifted page')
  const refs = '[跳转](#结尾) 和脚注[^b]、[^a]\n\n' + prose + '## 结尾\n\n[^a]: 说明\n\n    第二段\n\n' +
    prose + '## 结尾\n\n[^a]: 重复定义\n\n再次[^b]\n\n[^b]: 其他脚注'
  await app.replaceText(field, refs)
  const link = 'document.querySelector(".fl-md-preview button.fl-md-a")'
  await waitFor('!!document.querySelector(".fl-md-preview .fl-footnote") && !!' + link, 'cross-page references')
  await evaluate(link + '.click()')
  await waitFor('document.activeElement === document.querySelector(".fl-md-preview h2")', 'first cross-page heading')
  const citations = 'document.querySelectorAll(".fl-md-preview [data-fn]")'
  const notes = 'document.querySelectorAll(".fl-md-preview .fl-footnote")'
  assert.equal(await evaluate(notes + '.length'), 2)
  assert.equal(await evaluate(citations + '[1].title'), '说明\n\n第二段')
  assert.equal(await evaluate(citations + '[1].textContent'), '2')
  await evaluate(citations + '[2].click()')
  await waitFor('document.activeElement === ' + notes + '[1]', 'footnote on a different page')
  await evaluate(notes + '[1].querySelector("button").click()')
  await waitFor('document.activeElement === ' + citations + '[2]', 'return to the last citation')
  await app.replaceText(field, refs.replace('脚注[^b]', '脚注[^a]').replace('说明', '更新'))
  await waitFor(citations + '[1].textContent === "1" && ' + citations + '[0].title.startsWith("更新")', 'renumbered references')
  const list = Array.from({ length: 225 }, (_, i) => (i + 1) + '. [ ] 任务' + i + '\n  - [ ] 分项' + i).join('\n')
  await app.replaceText(field, list)
  const roots = 'document.querySelectorAll(".fl-md-preview > ol > li")'
  await waitFor(roots + '.length === 225', 'ordered list')
  assert.equal(await evaluate('document.querySelectorAll(".fl-md-preview > ol").length'), 1, 'continuous numbering')
  const shifted = '标题\n' + list
  await app.replaceText(field, shifted)
  await waitFor('document.querySelector(".fl-md-preview").textContent.startsWith("标题")', 'shifted list')
  await evaluate(roots + '[204].querySelector("ul .fl-task-box").click()')
  await waitFor('document.querySelector(".fl-memo-edit textarea").value === ' +
    JSON.stringify(shifted.replace('[ ] 分项204', '[x] 分项204')), 'nested task after a shifted list')
  console.log('Split task offsets, list continuity, footnote navigation, renumbering and heading navigation passed')
}

const notes = sizes.map(note)
const data = await fixture(0, notes)
const server = await preview({ root, configFile: false, build: { outDir }, preview: { host: '127.0.0.1', port: 0 } })
try {
  const app = await openApp(server.resolvedUrls.local[0], { data, ...viewport })
  try {
    await app.unlock()
    const browser = await app.cdp.send('Browser.getVersion')
    assert.equal(await app.evaluate('document.querySelector("script[type=module]").src.split("/").pop()'), entry)
    console.log(browser.product, entry, values.split ? 'split' : 'live', values.scenario, viewport, cpu + 'x CPU slowdown,', samples, 'inputs per note')
    for (const memo of notes) console.log(JSON.stringify(await measure(app, memo)))
    if (values.split) await checkSplit(app)
  } finally {
    app.close()
  }
} finally {
  await server.close()
}
