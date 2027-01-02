/** Local encrypted fixture only. Exercise editor storage and cloud checks in Chrome. */
import assert from 'node:assert/strict'
import { deriveRawKey, importVaultKey, seal } from '../../core/src/index.ts'
import { fixture, openApp } from './harness.mjs'

const stamp = '2030-01-01T12:00:00Z'
const memo = { id: 'story', content: '长篇旧文' + ('测试文本'.repeat(51) + '\n\n').repeat(1000),
  createdAt: stamp, updatedAt: stamp, editorMode: 'markdown', tags: [] }
const data = await fixture(0, [memo])
const header = JSON.parse(atob(data.vault.content))
const key = await importVaultKey(await deriveRawKey('demo', header.kdf))
const legacy = 'flomo-sim:draft:v1:' + encodeURIComponent(data.owner + '/' + data.repo + '@') + ':pref:history'
const record = { value: JSON.stringify([{ id: memo.id, time: 1700000000000, text: '迁移的旧版本' }]), base: '' }
const previous = JSON.stringify(await seal(key, JSON.stringify({ slot: legacy, text: JSON.stringify(record) })))
const init = `(() => {
  if (!sessionStorage.historySeeded) {
    sessionStorage.historySeeded = 'yes'
    localStorage.setItem(${JSON.stringify(legacy)}, ${JSON.stringify(previous)})
  }
  window.inspectLocal = (name, migrate = false) => new Promise((resolve, reject) => {
    const open = indexedDB.open('flomo-sim-local')
    open.onsuccess = () => {
      const db = open.result
      const tx = db.transaction(name, migrate ? 'readwrite' : 'readonly')
      const store = tx.objectStore(name)
      const keys = store.getAllKeys()
      const rows = store.getAll()
      rows.onsuccess = () => {
        if (!migrate) return
        // Simulate a pending queue from a pre-IDB version.
        keys.result.forEach((key, i) => localStorage.setItem(key, rows.result[i]))
        store.clear()
      }
      tx.oncomplete = () => { db.close(); resolve(rows.result) }
      tx.onabort = () => reject(tx.error)
    }
  })
  const serve = window.fetch
  window.fetch = (...args) => sessionStorage.offline ? Promise.reject(TypeError('Failed to fetch')) : serve(...args)
})()`
const url = process.argv[2] ?? 'http://127.0.0.1:5278/'
const app = await openApp(url + '#view=focus%3Astory', { data, init, width: 420, height: 900 })
const { evaluate, waitFor, cdp } = app
const field = '.fl-memo-edit textarea'
const done = '!document.querySelector(".fl-cloud-sync")?.disabled'
async function reload() {
  await evaluate('window.previousDocument = true')
  await cdp.send('Page.reload')
  await waitFor('!window.previousDocument && !!document.querySelector(".fl-cloud-sync") && ' + done, 'reopen fixture')
}

try {
  await app.unlock()
  await waitFor('!!document.querySelector("[data-memo-id=story]")', 'long story')
  await app.clickInMemo('长篇旧文', '编辑')
  await app.replaceText(field, '本机短稿')
  await waitFor('inspectLocal("pending").then(rows => rows.length === 1)', 'local commit')
  assert.equal(await evaluate('window.__flomoWrites.length'), 0)
  await app.clickLabel('版本历史')
  await waitFor('document.querySelectorAll(".fl-history[open] option").length === 2', 'migrated and new history')
  assert.equal(await evaluate('!!localStorage.getItem(' + JSON.stringify(legacy) + ')'), false)
  assert.equal(await evaluate('document.querySelector(".fl-history[open] .fl-version-diff pre").textContent.length'), memo.content.length)
  assert.equal(await evaluate('inspectLocal("history").then(rows => rows.length === 3 && !/长篇旧文|迁移的旧版本/.test(JSON.stringify(rows)))'), true)
  await evaluate('const select = document.querySelector(".fl-history[open] select"); select.value = "1"; select.dispatchEvent(new Event("change", { bubbles:true }))')
  await waitFor('document.querySelector(".fl-history[open] .fl-version-diff pre")?.textContent === "迁移的旧版本"', 'select history by date')
  await app.clickLabel('恢复此版本')
  await app.clickLabel('确认恢复到编辑器')
  await waitFor('document.querySelector(".fl-memo-edit textarea")?.value === "迁移的旧版本"', 'history restored to editor')
  await app.replaceText(field, '本机第二稿')
  await waitFor('document.querySelector(".fl-cloud-sync")?.title.startsWith("已存本机") && document.body.innerText.includes("本机第二稿")', 'second draft')
  await new Promise(resolve => setTimeout(resolve, 2400))
  assert.equal(await evaluate('window.__flomoWrites.length'), 0)
  await waitFor('window.__flomoWrites.length === 1 && inspectLocal("pending").then(rows => rows.length === 0)', 'single delayed cloud update')
  console.log('encrypted legacy history migration, >600 KB version and batched cloud save passed')

  await app.replaceText(field, '本机第三稿')
  await waitFor('inspectLocal("pending").then(rows => rows.length === 1)', 'pending before cold reload')
  const draftKey = legacy.replace(':pref:history', ':memo:story')
  await waitFor('!localStorage.getItem(' + JSON.stringify(draftKey) + ')', 'release redundant submitted draft')
  await evaluate('sessionStorage.offline = "yes"; inspectLocal("pending", true)')
  await reload()
  await waitFor('document.body.innerText.includes("离线中")', 'offline reload')
  assert.equal(await evaluate('inspectLocal("pending").then(rows => rows.length === 1 && !JSON.stringify(rows).includes("本机第三稿"))'), true)
  assert.equal(await evaluate('Object.keys(localStorage).some(key => key.includes(":pending:"))'), false)
  const updatedAt = '2030-01-02T12:00:00Z'
  const remote = { ...memo, content: '另一台的修改', updatedAt }
  const shard = { v: 1, month: '2030-01', updatedAt, ...await seal(key, JSON.stringify([remote])) }
  const write = { path: 'data/2030-01.json', sha: 'cloud-version',
    body: JSON.stringify({ content: btoa(JSON.stringify(shard)) }) }
  await evaluate('window.__flomoWrites.push(' + JSON.stringify(write) + '); sessionStorage.removeItem("offline"); window.dispatchEvent(new Event("online"))')
  await waitFor('document.body.innerText.includes("对比处理") && window.__flomoWrites.length === 3 && ' + done, 'conflict copy saved')
  await reload()
  await app.clickLabel('对比处理')
  const diff = await evaluate('[...document.querySelectorAll(".fl-conflict .fl-version-diff pre")].map(el=>el.innerText)')
  assert.deepEqual(diff, ['另一台的修改', '本机第三稿'])
  assert.equal(await evaluate('document.querySelector(".fl-conflict").scrollWidth <= document.querySelector(".fl-conflict").clientWidth'), true)
  await app.replaceText('.fl-conflict textarea', '合并了两边的笔记')
  await app.clickLabel('合并到原笔记')
  await waitFor('!document.body.innerText.includes("对比处理") && window.__flomoWrites.length === 4 && ' + done, 'merge saved')
  await reload()
  await waitFor('document.body.innerText.includes("合并了两边的笔记") || document.querySelector(".fl-memo-edit textarea")?.value === "合并了两边的笔记"', 'merged content after reload')
  assert.equal(await evaluate('document.body.innerText.includes("对比处理")'), false)
  console.log('offline pending migration, conflict review after reload and durable merge passed')
} finally {
  app.close()
}
