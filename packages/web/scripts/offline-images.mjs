/** A local encrypted fixture. No requests go to GitHub or an object store. */
import assert from 'node:assert/strict'
import { fixture, openApp } from './harness.mjs'

const url = process.argv[2] ?? 'http://127.0.0.1:5278/'
const stamp = '2030-01-01T12:00:00Z'
const data = await fixture(0, [{ id: 'photo', content: '离线插图', editorMode: 'markdown',
  createdAt: stamp, updatedAt: stamp, tags: [] }])
const init = `(() => {
  const serve = window.fetch
  window.fetch = async (input, options) => {
    if (sessionStorage.offline) throw new TypeError('Failed to fetch')
    if (window.pauseCheck && String(input).includes('vault.json')) await window.pauseCheck
    if (window.dropResponse && options?.method === 'PUT' && String(input).includes('/media/')) {
      await serve(input, options)
      window.dropResponse = false
      window.alreadyStored = true
      throw new TypeError('Failed to fetch')
    }
    if (window.alreadyStored && options?.method === 'PUT' && String(input).includes('/media/')) {
      window.alreadyStored = false
      return new Response(JSON.stringify({ message: 'already exists' }), { status: 422 })
    }
    return serve(input, options)
  }
  window.queued = (name = 'attachments') => new Promise((resolve, reject) => {
    const open = indexedDB.open('flomo-sim-local')
    open.onsuccess = () => {
      const db = open.result
      const rows = db.transaction(name).objectStore(name).getAll()
      rows.onsuccess = () => resolve(rows.result)
      rows.onerror = () => reject(rows.error)
      db.close()
    }
    open.onerror = () => reject(open.error)
  })
  const add = IDBObjectStore.prototype.add
  IDBObjectStore.prototype.add = function(...args) {
    if (window.rejectImage && this.name === 'attachments') throw new DOMException('quota', 'QuotaExceededError')
    return add.apply(this, args)
  }
  window.pasteImage = async () => {
    const canvas = document.createElement('canvas')
    canvas.width = 64
    canvas.height = 32
    canvas.getContext('2d').fillRect(0, 0, 64, 32)
    const blob = await new Promise(resolve => canvas.toBlob(resolve))
    const transfer = new DataTransfer()
    transfer.items.add(new File([blob], 'paste.png', { type: 'image/png' }))
    const field = document.querySelector('.fl-memo-edit textarea')
    field.focus()
    field.setSelectionRange(field.value.length, field.value.length)
    field.dispatchEvent(new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true }))
  }
})()`
const app = await openApp(url + '#view=focus%3Aphoto', { data, init, width: 980, height: 880 })
const { evaluate, waitFor, cdp } = app
const field = 'document.querySelector(".fl-memo-edit textarea")'
const image = '[...document.querySelectorAll("[data-memo-id=photo] img")].some(el => el.naturalWidth === 64)'
const pending = 'queued().then(rows => rows.length === 1)'
const done = 'document.querySelector(".fl-cloud-sync")?.title.startsWith("已同步")'
try {
  await app.unlock()
  await waitFor(done, 'opening sync')
  await app.clickInMemo('离线插图', '编辑')
  await evaluate('sessionStorage.offline = "yes"; window.rejectImage = true; pasteImage()')
  await waitFor('document.body.innerText.includes("暂时无法保存离线图片")', 'quota error')
  assert.equal(await evaluate(field + '.value'), '离线插图')
  assert.deepEqual(await evaluate('queued()'), [])
  await evaluate('window.rejectImage = false; pasteImage()')
  await waitFor(pending, 'durable offline image after network failure')
  await waitFor(field + '?.value.includes(".jpg")', 'inserted offline image ref')
  await waitFor('document.querySelector(".fl-cloud-sync")?.title.includes("1 张图片待同步")', 'visible queued image count')
  assert.equal(await evaluate('queued().then(rows => !/image\\/|\\.jpg|离线插图|paste.png/.test(JSON.stringify(rows)))'), true)
  const body = await evaluate(field + '.value')
  await waitFor('queued("pending").then(rows => rows.length === 1)', 'durable offline memo')
  assert.equal((await app.writes()).length, 0)
  await evaluate('window.oldPage = true')
  await cdp.send('Page.reload')
  await waitFor('!window.oldPage && ' + field + '?.value.includes(".jpg") && document.body.innerText.includes("离线中")', 'offline reload')
  assert.equal(await evaluate(field + '.value.trimEnd()'), body.trimEnd())
  await app.clickLabel('实时预览')
  await waitFor(image, 'offline preview from the encrypted queue')
  await evaluate('window.dropResponse = true; sessionStorage.removeItem("offline"); window.dispatchEvent(new Event("online"))')
  await waitFor('window.alreadyStored && !document.querySelector(".fl-cloud-sync").disabled', 'media response lost')
  assert.equal(await evaluate(pending), true)
  assert.equal((await app.writes()).length, 1)
  await evaluate('window.dispatchEvent(new Event("online"))')
  await waitFor(done, 'recovered from missing upload acknowledgement')
  const writes = await app.writes()
  assert.deepEqual(writes.map(w => w.path.split('/')[0]), ['media', 'data'])
  assert.ok(body.includes(writes[0].path.slice(6)))
  assert.deepEqual(await evaluate('queued()'), [])
  assert.deepEqual(await evaluate('queued("pending")'), [])
  await evaluate('window.pauseCheck = new Promise(resolve => window.resumeCheck = resolve); document.querySelector(".fl-cloud-sync").click()')
  await waitFor('document.querySelector(".fl-cloud-sync").disabled', 'blocked cloud check')
  await evaluate('pasteImage()')
  await waitFor(pending, 'queue during foreground cloud check')
  assert.equal((await app.writes()).length, 2)
  await evaluate('window.resumeCheck()')
  await waitFor('window.__flomoWrites.length >= 3 && queued().then(rows => !rows.length)', 'verified upload')
  assert.match((await app.writes())[2].path, /^media\//)
  console.log('Quota failure, offline paste, cold preview, lost response retry, write order and paste during cloud check passed.')
} finally {
  app.close()
}
