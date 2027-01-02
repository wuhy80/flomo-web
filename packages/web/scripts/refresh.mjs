/**
 * Run after pnpm build. Test a Pages-style subpath in Chrome, including the
 * service worker lifecycle, with an encrypted demo notebook and no live API.
 */
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import { openApp, fixture } from './harness.mjs'

const dist = new URL('../dist/', import.meta.url)
const index = await readFile(new URL('index.html', dist), 'utf8')
const worker = await readFile(new URL('sw.js', dist), 'utf8')
const build = JSON.parse(/^const BUILD = (.+)$/m.exec(worker)[1])
const entry = /src="\.\/(assets\/index-[^"]+\.js)"/.exec(index)[1]
const nextEntry = 'assets/index-updated1.js'
const lazy = build.files.find(path => path.startsWith('./assets/temml-')).slice(2)
const scope = '/flomo-web/'
let mode = 'initial'
let navigations = 0
let entries = 0
const assets = []
const server = createServer(async (req, res) => {
  const path = new URL(req.url, 'http://localhost').pathname
  if (!path.startsWith(scope)) return res.writeHead(404).end()
  const name = path.slice(scope.length) || 'index.html'
  if (!/^(assets\/)?[\w.-]+$/.test(name)) return res.writeHead(404).end()
  if (name === 'index.html') navigations++
  if (name === entry) entries++
  if (name.startsWith('assets/')) assets.push(name)
  if (mode === 'offline') return res.destroy()
  if (mode === 'slow' && name === 'index.html') await delay(3000)
  try {
    const type = name.endsWith('.js') ? 'text/javascript' : name.endsWith('.html') ? 'text/html'
      : name.endsWith('.png') ? 'image/png' : 'application/manifest+json'
    let body = await readFile(new URL(name === nextEntry ? entry : name, dist))
    if (name === 'sw.js' && mode === 'broken') {
      body = worker.replaceAll(entry, 'assets/missing-12345678.js')
        .replace(/"version":"[^"]+"/, '"version":"broken"')
    } else if (name === 'sw.js' && mode === 'updated') {
      body = worker.replaceAll(entry, nextEntry)
        .replace('<title>flomo</title>', '<title>flomo updated</title>')
        .replace(/"version":"[^"]+"/, '"version":"updated"')
    }
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store' }).end(body)
  } catch { res.writeHead(404).end() }
})
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
const url = 'http://127.0.0.1:' + server.address().port + scope
let app
try {
  app = await openApp(url, { data: await fixture(1070) })
  const { cdp, evaluate, waitFor } = app
  await app.unlock()
  await waitFor('!!navigator.serviceWorker.controller', 'the installed app shell')
  // The fixture replaces fetch with an API double. XHR still uses the worker.
  const readAsset = name => evaluate(`new Promise(resolve => {
    const request = new XMLHttpRequest()
    request.open('GET', ${JSON.stringify(name)})
    request.onloadend = () => resolve(request.status === 200 && request.responseText.length > 20)
    request.send()
  })`)
  assert(await readAsset(lazy), 'cache one optional feature')
  assert(await evaluate(`caches.match(${JSON.stringify(lazy)}).then(Boolean)`))
  const reload = async () => {
    const previous = await evaluate('performance.timeOrigin')
    await cdp.send('Page.reload')
    await waitFor(`performance.timeOrigin !== ${previous} && !!document.querySelector(".fl-memo")`, 'decrypted notes')
    const timing = await evaluate(`(() => {
      const nav = performance.getEntriesByType("navigation")[0]
      return { htmlMs: Math.round(nav.responseEnd), contentMs: Math.round(nav.domContentLoadedEventEnd),
        firstPaintMs: Math.round(performance.getEntriesByName("first-contentful-paint")[0]?.startTime ?? 0),
        title: document.title }
    })()`)
    console.log(mode, timing)
    return timing
  }
  mode = 'slow'
  navigations = entries = 0
  await reload()
  assert.deepEqual([navigations, entries], [0, 0], 'refresh must not request HTML or the entry')
  mode = 'offline'
  await reload()
  assert.deepEqual([navigations, entries], [0, 0], 'an offline reload must use the complete local build')

  const update = () => evaluate(`(async () => {
    const reg = await navigator.serviceWorker.ready
    await reg.update()
    const installing = reg.installing
    if (!installing) return 'no update'
    return new Promise(resolve => installing.addEventListener('statechange', () => {
      if (['activated','redundant'].includes(installing.state)) resolve(installing.state)
    }))
  })()`)
  const required = () => assets.filter(name => build.assets.includes('./' + name) || name === nextEntry)
  mode = 'broken'
  assets.length = 0
  assert.equal(await update(), 'redundant', 'incomplete update must not take control')
  assert.deepEqual(required(), [], 'failed upgrade reuses already installed dependencies')
  assert(assets.includes('assets/missing-12345678.js'))
  assert.equal((await reload()).title, 'flomo')
  mode = 'updated'
  assets.length = 0
  assert.equal(await update(), 'activated', 'a complete release must take control')
  assert.deepEqual(required(), [nextEntry], 'only the changed entry is downloaded')
  assert.equal(await evaluate('document.title'), 'flomo', 'no forced reload during editing')
  mode = 'offline'
  assets.length = 0
  assert(await readAsset(entry), 'the already open page can still read its own entry')
  assert(await readAsset(lazy), 'optional features cached before upgrading still work offline')
  assert.equal((await reload()).title, 'flomo updated')
  assert.deepEqual(required(), [], 'the new build starts offline')
  assert(!assets.includes(lazy))
  console.log('local navigation, offline reload, atomic upgrades, old pages and asset reuse passed')
} finally {
  app?.close()
  server.close()
  server.closeAllConnections()
}
