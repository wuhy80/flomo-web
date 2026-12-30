/**
 * Exercise migration, incremental reads and offline startup against the same
 * encrypted fixture in a real Chrome profile. Run with a local Vite URL.
 */
import assert from 'node:assert/strict'
import { deriveRawKey, importVaultKey, sealBytes } from '../../core/src/index.ts'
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
  window.fetch = async (...args) => {
    if (sessionStorage.offline) throw new TypeError('Failed to fetch')
    if (String(args[0]).includes('/media/')) {
      window.mediaReads++
      return new Response(JSON.stringify({ content: ${JSON.stringify(image)}, sha: 'demo-media' }))
    }
    return serve(...args)
  }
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
  console.log('migrated', months.length, 'encrypted months, 1 encrypted image, 4 GitHub text requests')

  await app.typeInto('.fl-composer textarea', '未提交的本机草稿')
  await waitFor('document.body.innerText.includes("输入已自动备份")', 'saved draft')
  await evaluate('sessionStorage.offline = "1"')
  await cdp.send('Page.reload')
  await waitFor('document.body.innerText.includes("离线中")', 'offline preview')
  await waitFor(media, 'cached images')
  assert.equal(await evaluate('window.mediaReads'), 0)
  assert.equal(await evaluate('!!' + editor), false)
  await app.typeInto('.fl-search input', '第1070篇')
  await waitFor('document.querySelectorAll(".fl-memo").length === 1', 'offline global search')
  assert.ok((await app.memos())[0].includes('第1070篇'))
  assert.equal(await evaluate('document.documentElement.scrollWidth <= innerWidth'), true)
  await evaluate('sessionStorage.removeItem("offline")')
  await app.clickLabel('重新同步')
  await waitFor('!!' + editor, 'editing after reconnect')
  assert.equal(await evaluate(editor + '.value'), '未提交的本机草稿')
  assert.equal(await evaluate('document.querySelector(".fl-search input").value'), '第1070篇')
  assert.deepEqual(await evaluate('window.__flomoReads'), ['vault.json', 'data', 'todo.json', 'tags.json'])
  console.log('offline reading, image reuse, global search and draft restoration passed')

  await evaluate('location.hash = "#view=settings"')
  await waitFor('document.querySelector("details")?.innerText.includes("启动详情")', 'startup stats')
  await app.clickLabel('断开并清除本机凭据')
  await waitFor('!localStorage.getItem("flomo-sim:trust:v1")', 'forget trusted key')
  assert.deepEqual(await evaluate('cachedData()'), [[], [], []])
  console.log('disconnect cleared cached ciphertext and device trust')
} finally {
  app.close()
}
