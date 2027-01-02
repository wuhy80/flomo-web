/** Run after a web build. Optional positional argument is an alternate dist directory. */
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { preview } from 'vite'
import { fixture, openApp } from './harness.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const outDir = process.argv[2] ? resolve(process.argv[2]) : resolve(root, 'dist')
const count = 500
const samples = 30
const stamp = '2030-02-03T12:00:00Z'
const content = Array.from({ length: count }, (_, i) =>
  i % 5 ? '  - 条目 ' + i + ' **阅读** 并补充笔记' : '- 大纲测试 ' + i).join('\n')
const data = await fixture(0, [
  { id: 'rows', content, editorMode: 'outline', createdAt: stamp, updatedAt: stamp, tags: [] },
])
const server = await preview({ root, configFile: false, build: { outDir }, preview: { host: '127.0.0.1', port: 0 } })

function report(name, values) {
  assert.equal(values.length, samples)
  assert(values.every(Number.isFinite))
  values.sort((a, b) => a - b)
  const ms = q => Math.round(values[Math.ceil(q * samples) - 1] * 100) / 100
  console.log(JSON.stringify({ name, rows: count, samples, p50ms: ms(.5), p95ms: ms(.95) }))
}

// Measure synchronous input up to the window listener, after React's delegated
// input handler. A warm-up and a paint between samples keep edits independent.
function prepare(selector) {
  const field = document.querySelector(selector)
  field.focus()
  field.setSelectionRange(field.value.length, field.value.length)
  const events = new AbortController()
  const times = []
  let start
  field.addEventListener('beforeinput', () => { start = performance.now() }, { signal: events.signal })
  window.addEventListener('input', e => {
    if (e.target === field) times.push(performance.now() - start)
  }, { signal: events.signal })
  window.finishInput = () => {
    events.abort()
    delete window.finishInput
    return times
  }
  return field.value
}

// Hover latency ends when the correct branch has actually been highlighted.
// Alternate branches rather than walking only siblings with the same parent.
async function hover(n) {
  const rows = document.querySelectorAll('.fl-outline-body .fl-outline-row')
  const times = []
  for (let i = 0; i < n; i++) {
    await new Promise(requestAnimationFrame)
    const root = (i % 8) * 5
    const child = rows[root + 2]
    const start = performance.now()
    const changed = new Promise(resolve => {
      const observer = new MutationObserver(() => {
        if (child.dataset.lineage === 'true' && rows[root].dataset.lineage === 'true') {
          clearTimeout(timer)
          observer.disconnect()
          resolve(performance.now() - start)
        }
      })
      observer.observe(child.parentElement, { attributes: true, attributeFilter: ['data-lineage'], subtree: true })
      const timer = setTimeout(() => { observer.disconnect(); resolve(null) }, 1500)
    })
    child.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
    const elapsed = await changed
    if (elapsed === null) break
    times.push(elapsed)
  }
  return times
}

async function run(app) {
  const { cdp, evaluate, waitFor } = app
  const frame = () => evaluate('new Promise(requestAnimationFrame)')
  const type = async (name, selector) => {
    const initial = await evaluate('(' + prepare + ')(' + JSON.stringify(selector) + ')')
    assert.equal(typeof initial, 'string')
    const text = '字'.repeat(samples + 5)
    for (const char of text) {
      await frame()
      await cdp.send('Input.insertText', { text: char })
    }
    assert.equal(await evaluate('document.activeElement.value'), initial + text)
    report(name, (await evaluate('window.finishInput()')).slice(5))
  }
  await app.unlock()
  await evaluate('location.hash = "#view=focus:rows"')
  await waitFor('!!document.querySelector(".fl-reading-body [data-memo-id=rows]")', 'outline')
  await app.clickInMemo('大纲测试', '编辑')
  await waitFor('document.querySelectorAll(".fl-outline-body textarea[data-node]").length === ' + count, 'outline rows')
  report('outline-hover', (await evaluate('(' + hover + ')(' + (samples + 5) + ')')).slice(5))
  assert.equal(await evaluate('document.querySelectorAll(".fl-outline-row[data-lineage=true]").length'), 2)
  await type('outline-input', '.fl-outline-body .fl-outline-row:nth-child(3) textarea[data-node]')
  const fold = 'document.querySelector(".fl-outline-body .fl-outline-fold").click()'
  await evaluate(fold)
  await waitFor('document.querySelectorAll(".fl-outline-body textarea[data-node]").length === ' + (count - 4), 'folded branch')
  await evaluate(fold)
  await waitFor('document.querySelectorAll(".fl-outline-body textarea[data-node]")[2]?.value.endsWith("字")', 'unfolded edit')
  await evaluate('location.hash = "#view=todo"')
  const draft = '.fl-todo-add textarea'
  await app.replaceText(draft, Array.from({ length: count }, (_, i) => '项目阶段任务 ' + i).join('\n'))
  await evaluate('document.querySelector(".fl-task-create").click()')
  await waitFor('document.querySelectorAll(".fl-todo-item").length === ' + count, 'task rows')
  await type('todo-draft', draft)
  await evaluate('document.querySelector(".fl-todo-text").click()')
  await type('todo-title', '.fl-todo-edit')
  await evaluate('document.activeElement.blur()')
  await waitFor('!!document.querySelector(".fl-todo-text")?.textContent.endsWith("字")', 'title committed')
  await evaluate('document.querySelector(".fl-todo-act[title=添加子任务]").click()')
  await type('todo-child', '.fl-todo-subquick input')
  await evaluate('document.activeElement.blur()')
  await waitFor('!!document.querySelector(".fl-todo-subprogress")', 'subtask committed')
  await app.clickLabel('已完成')
  await app.clickLabel('全部任务')
  assert.equal(await evaluate('document.querySelector(".fl-todo-add textarea")?.value'), '字'.repeat(samples + 5))
  await waitFor('!!document.querySelector(".fl-todo-children .fl-todo-text")', 'new child in the expanded task tree')
}

try {
  const app = await openApp(server.resolvedUrls.local[0], { data })
  try {
    console.log((await app.cdp.send('Browser.getVersion')).product, outDir)
    await run(app)
  } finally { app.close() }
} finally { await server.close() }
