/**
 * Exercise migration, incremental reads and offline startup against the same
 * encrypted fixture in a real Chrome profile. Run with a local Vite URL.
 */
import assert from 'node:assert/strict'
import { deriveRawKey, importVaultKey, seal, sealBytes } from '../../core/src/index.ts'
import { fixture, openApp } from './harness.mjs'

const url = process.argv[2] ?? 'http://127.0.0.1:5278/'
const date = '2030-01-01T12:00:00Z'
const ref = '2030-01-01/demo.jpg'
const data = await fixture(1070, [{
  id: 'image', content: '测试插图\n![测试图片](' + ref + ')', images: [ref],
  createdAt: date, updatedAt: date, tags: [],
}])
const header = JSON.parse(atob(data.vault.content))
const key = await importVaultKey(await deriveRawKey('demo', header.kdf))
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64')
const image = btoa(JSON.stringify({ v: 1, mime: 'image/png', ...await sealBytes(key, png) }))
const legacy = 'flomo-sim:cache:v1:demo/flomo-demo@default:'
const init = `(() => {
  const prefix = ${JSON.stringify(legacy)}
  if (!sessionStorage.seeded) {
    const set = (name, value) => localStorage.setItem(prefix + name, JSON.stringify(value))
    const saveFile = f => ({ text: atob(f.content), sha: f.sha })
    const shards = ${JSON.stringify(data.shards)}
    set('file:vault.json', saveFile(${JSON.stringify(data.vault)}))
    set('dir:data', shards.map(({ name, sha, path }) => ({ name, sha, path })))
    shards.forEach(s => set('file:' + s.path, saveFile(s)))
    sessionStorage.seeded = 'yes'
  }
  const serve = window.fetch
  window.mediaReads = 0
  window.indexedRows = 0
  const NativeWorker = window.Worker
  window.Worker = class extends NativeWorker {
    constructor(url, options) {
      super(url, options)
      if (String(url).includes('memo-index.worker')) this.addEventListener('message', ({ data }) => {
        window.indexedRows += data.length
      })
    }
  }
  window.fetch = async (...args) => {
    if (sessionStorage.offline) throw new TypeError('Failed to fetch')
    if (String(args[0]).includes('/media/')) {
      window.mediaReads++
      return new Response(JSON.stringify({ content: ${JSON.stringify(image)}, sha: 'demo-media' }))
    }
    return serve(...args)
  }
  window.localValues = (name = 'pending') => new Promise((resolve, reject) => {
    const open = indexedDB.open('flomo-sim-local')
    open.onsuccess = () => {
      const db = open.result
      if (!db.objectStoreNames.contains(name)) { db.close(); reject(Error('Missing store ' + name)); return }
      const request = db.transaction(name).objectStore(name).getAll()
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
      db.close()
    }
    open.onerror = () => reject(open.error)
  })
  window.cachedData = () => new Promise(resolve => {
    const open = indexedDB.open('flomo-sim-ciphertext')
    open.onsuccess = async () => {
      const db = open.result
      const names = ['manifests', 'months', 'images']
      const tx = db.transaction(names)
      const result = await Promise.all(names.map(name => new Promise(done => {
        const request = tx.objectStore(name).getAll()
        request.onsuccess = () => done(request.result)
      })))
      db.close()
      resolve(result)
    }
  })
})()`
const app = await openApp(url, { data, init, width: 420, height: 900 })
const { evaluate, waitFor, cdp } = app
const editor = 'document.querySelector(".fl-composer textarea")'
const media = 'document.querySelectorAll(".fl-memo img[src^=blob]").length === 2'
try {
  await app.unlock()
  await waitFor(media, 'both inline and attached image')
  assert.equal(await evaluate('window.mediaReads'), 1)
  assert.deepEqual(await evaluate('window.__flomoReads'), ['vault.json', 'data', 'todo.json', 'tags.json'])
  assert.equal(await evaluate(`Object.keys(localStorage).some(k => k.startsWith('${legacy}'))`), false)
  const [manifests, months, images] = await evaluate('cachedData()')
  assert.equal(manifests.length, 1)
  assert.equal(months.length, data.shards.length)
  assert.ok(!JSON.stringify([manifests, months]).includes('测试插图'))
  assert.equal(images.length, 1)
  assert.deepEqual(Object.values(images[0]), [...Buffer.from(image, 'base64')])
  await waitFor('window.indexedRows >= 1070', 'background search index ready')
  console.log('migrated', months.length, 'encrypted months, 1 encrypted image, 4 GitHub text requests')

  await app.typeInto('.fl-composer textarea', '未提交的本机草稿')
  await waitFor('document.body.innerText.includes("输入已自动备份")', 'saved draft')
  await evaluate('sessionStorage.offline = "1"')
  await cdp.send('Page.reload')
  await waitFor('document.body.innerText.includes("离线中")', 'offline preview')
  await waitFor(media, 'cached images')
  assert.equal(await evaluate('window.mediaReads'), 0)
  assert.equal(await evaluate(editor + '.value'), '未提交的本机草稿')
  await app.typeInto('.fl-search input', '第1070篇')
  await waitFor('document.querySelectorAll(".fl-memo").length === 1', 'offline global search')
  assert.ok((await app.memos())[0].includes('第1070篇'))
  assert.equal(await evaluate('document.documentElement.scrollWidth <= innerWidth'), true)
  await app.clickInMemo('第1070篇', '编辑')
  const edit = 'document.querySelector(".fl-memo-edit textarea")'
  await app.replaceText('.fl-memo-edit textarea', '第1070篇 离线编辑的笔记')
  await waitFor('localValues().then(rows => rows.length === 1)', 'encrypted offline edit')
  assert.equal(await evaluate('Object.keys(localStorage).some(k => k.includes(":pending:"))'), false)
  assert.equal(await evaluate('localValues().then(rows => JSON.stringify(rows).includes("离线编辑的笔记"))'), false)
  assert.equal(await evaluate('JSON.stringify(localStorage).includes("离线编辑的笔记")'), false)
  assert.equal(await evaluate('window.__flomoWrites.length'), 0)
  await evaluate('sessionStorage.removeItem("offline")')
  await app.clickLabel('重新同步')
  await waitFor('window.__flomoWrites.length === 1 && localValues().then(rows => !rows.length)', 'sync after reconnect')
  assert.equal(await evaluate(edit + '.value'), '第1070篇 离线编辑的笔记')
  assert.equal(await evaluate(editor + '.value'), '未提交的本机草稿')
  assert.equal(await evaluate('document.querySelector(".fl-search input").value'), '第1070篇')
  assert.deepEqual(await evaluate('window.__flomoReads'), ['vault.json', 'data', 'todo.json', 'tags.json'])
  console.log('offline reading, image reuse, global search, draft restoration and manual sync passed')

  // A cold offline reload must restore the card, not just an invisible pending request.
  await evaluate('location.hash = "#view=focus%3Aimage"')
  await waitFor('!!document.querySelector("[data-memo-id=image]")', 'focus on the image note')
  await app.clickInMemo('测试插图', '编辑')
  await evaluate('sessionStorage.offline = "1"')
  await app.replaceText('[data-memo-id="image"] textarea', '正在离线写作，等待重新联网')
  await waitFor('localValues().then(rows => rows.length === 1)', 'stored locally before upload')
  assert.equal(await evaluate('window.__flomoWrites.length'), 1)
  await evaluate('document.querySelector(".fl-cloud-sync").click()')
  await waitFor('document.body.innerText.includes("离线中")', 'failed upload left a local copy')
  await evaluate('document.querySelector(\'[data-memo-id="image"] textarea\').setSelectionRange(3, 3)')
  await new Promise(resolve => setTimeout(resolve, 500))
  await evaluate('window.__previous = true')
  await cdp.send('Page.reload')
  await waitFor('!window.__previous && !!' + edit + ' && document.body.innerText.includes("离线中")', 'offline editor restored')
  assert.equal(await evaluate(edit + '.value'), '正在离线写作，等待重新联网')
  assert.equal(await evaluate(edit + '.selectionStart'), 3)
  const replaceRemote = async content => {
    const updatedAt = '2030-01-02T09:00:00Z'
    const record = { id: 'image', content, createdAt: date, updatedAt, tags: [], images: [ref] }
    const shard = { v: 1, month: '2030-01', updatedAt, ...await seal(key, JSON.stringify([record])) }
    const write = { path: 'data/2030-01.json', sha: 'other-' + content.length,
      body: JSON.stringify({ content: btoa(JSON.stringify(shard)) }) }
    await evaluate('window.__flomoWrites.push(' + JSON.stringify(write) + ')')
  }
  await evaluate('sessionStorage.removeItem("offline"); window.dispatchEvent(new Event("online"))')
  await waitFor('window.__flomoWrites.length === 2 && localValues().then(rows => !rows.length)', 'automatic sync after online event')
  console.log('offline reload, caret restoration and automatic sync passed')

  await evaluate('sessionStorage.offline = "1"; window.__previous = true')
  await cdp.send('Page.reload')
  await waitFor('!window.__previous && !!' + edit + ' && document.body.innerText.includes("离线中")', 'editing before background read')
  await replaceRemote('另一台设备更新的正文')
  await evaluate('sessionStorage.removeItem("offline"); window.dispatchEvent(new Event("online"))')
  await waitFor(edit + '?.value === "另一台设备更新的正文"', 'untouched editor follows background sync')
  await waitFor('!document.querySelector(".fl-cloud-sync").disabled', 'first sync complete')
  await replaceRemote('切回窗口后读到另一台设备更新的内容')
  await evaluate(`(() => {
    const now = Date.now
    Date.now = () => now() + 31000
    window.dispatchEvent(new Event('focus'))
    Date.now = now
  })()`)
  await waitFor(edit + '?.value === "切回窗口后读到另一台设备更新的内容"', 'focus retrieves a changed month')
  await waitFor('!document.querySelector(".fl-cloud-sync").disabled', 'foreground sync complete')
  await evaluate('sessionStorage.offline = "1"; window.__previous = true')
  await cdp.send('Page.reload')
  await waitFor('!window.__previous && !!' + edit + ' && document.body.innerText.includes("离线中")', 'editing the synced revision')
  await app.replaceText('.fl-memo-edit textarea', '保留我刚输入的正文')
  await replaceRemote('另一台设备又一次更新的正文')
  await evaluate('sessionStorage.removeItem("offline"); window.dispatchEvent(new Event("online"))')
  await waitFor('document.body.innerText.includes("这条笔记已有更新")', 'unsent text protected from incoming revision')
  assert.equal(await evaluate(edit + '.value'), '保留我刚输入的正文')
  console.log('incoming edits update a clean field and preserve a changed draft')

  await evaluate('location.hash = "#view=all&page=2"')
  await waitFor('document.querySelectorAll(".fl-memo").length > 1', 'second page')
  await evaluate('document.querySelector(".fl-root").scrollTop = 600')
  await new Promise(resolve => setTimeout(resolve, 500))
  await evaluate('window.__previous = true; history.replaceState(null, "", location.pathname)')
  await cdp.send('Page.reload')
  await waitFor('!window.__previous && location.hash.includes("page=2") && document.querySelector(".fl-root")?.scrollTop === 600', 'page and scroll restored from encrypted workspace')
  assert.equal(await evaluate('document.querySelector(".fl-search input").value'), '')
  console.log('last page and scroll position restored without a search term')

  await evaluate('location.hash = "#view=settings"')
  await waitFor('document.querySelector("details")?.innerText.includes("启动详情")', 'startup stats')
  await evaluate('window.disconnectWarnings = []; window.confirm = msg => { disconnectWarnings.push(msg); return false }')
  await app.clickLabel('断开并清除本机凭据')
  assert.equal(await evaluate('disconnectWarnings[0]?.includes("草稿") && !!localStorage.getItem("flomo-sim:config:v1")'), true)
  await evaluate('window.confirm = () => true')
  await app.clickLabel('断开并清除本机凭据')
  await waitFor('!localStorage.getItem("flomo-sim:trust:v1")', 'forget trusted key')
  assert.deepEqual(await evaluate('cachedData()'), [[], [], []])
  assert.deepEqual(await evaluate('localValues("history")'), [])
  assert.deepEqual(await evaluate('localValues("pending")'), [])
  assert.deepEqual(await evaluate('localValues("attachments")'), [])
  console.log('disconnect cleared cached ciphertext, encrypted history, pending data and device trust')
} finally {
  app.close()
}
