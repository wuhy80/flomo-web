/**
 * Tests for the service worker's routing.
 *
 * A service worker is the one artifact here that cannot be verified by looking
 * at it, and whose failure mode is an app that appears broken and stays that way.
 * So its handlers are exercised for real: the file is loaded into a sandbox with
 * a fake Cache Storage and a fetch that can be cut, and each routing decision is
 * asserted.
 *
 * The decisions worth pinning are the ones that protect the user:
 * navigation uses the installed entry without a network round trip, and a broken
 * update cannot take over. Cross-origin requests are left alone (the vault lives behind
 * api.github.com and must not be cached here), and non-GET is never touched.
 */

import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'
import { describe, it } from 'node:test'

const swPath = join(dirname(dirname(fileURLToPath(import.meta.url))), 'public', 'sw.js')
const ORIGIN = 'https://flomo.test'
const scope = ORIGIN + '/flomo-web/'
const build = {
  version: 'demo',
  html: '<html><script type="module" src="./assets/index-abc12345.js"></script></html>',
  assets: ['./assets/index-abc12345.js', './assets/main-abcdef12.css'],
  files: ['./assets/index-abc12345.js', './assets/main-abcdef12.css', './assets/lazy-abc12345.js'],
}
const cacheName = 'flomo-shell:/flomo-web/:assets'

/** The subset of `Request` the worker reads. */
interface FakeRequest {
  url: string
  method: string
  mode: string
  clone(): FakeRequest
}

/**
 * Build a request.
 * @param url - absolute URL.
 * @param mode - the request mode.
 * @param method - the HTTP method.
 * @returns the request.
 */
function makeRequest(url: string, mode = 'no-cors', method = 'GET'): FakeRequest {
  const request: FakeRequest = { url, method, mode, clone: () => request }
  return request
}

/** A `Cache` backed by a Map. */
class FakeCache {
  readonly entries = new Map<string, Response>()
  private readonly doFetch: (input: unknown) => Promise<Response>

  /**
   * @param doFetch - the fetch implementation to fill from.
   */
  constructor(doFetch: (input: unknown) => Promise<Response>) {
    this.doFetch = doFetch
  }

  async addAll(urls: string[]): Promise<void> {
    const responses = await Promise.all(urls.map(async url => {
      const response = await this.doFetch(url)
      if (!response.ok) throw new Error(`add failed: ${url}`)
      return [url, response] as const
    }))
    for (const [url, response] of responses) this.entries.set(url, response)
  }

  /**
   * @param request - the request to key on.
   * @param response - the response to store.
   */
  async put(request: FakeRequest | string, response: Response): Promise<void> {
    this.entries.set(typeof request === 'string' ? request : request.url, response)
  }

  async keys() {
    return [...this.entries.keys()].map(url => makeRequest(url))
  }

  async delete(request: FakeRequest) {
    return this.entries.delete(request.url)
  }

  /**
   * @param request - a request or a URL string.
   * @param options - `ignoreSearch` mirrors the real option.
   * @returns the stored response, or undefined.
   */
  async match(
    request: FakeRequest | string,
    options?: { ignoreSearch?: boolean },
  ): Promise<Response | undefined> {
    const key = typeof request === 'string' ? request : request.url
    const exact = this.entries.get(key)
    if (exact !== undefined) return exact.clone()
    if (options?.ignoreSearch === true) {
      const base = key.split('?')[0]
      for (const [stored, response] of this.entries) {
        if (stored.split('?')[0] === base) return response
      }
    }
    return undefined
  }
}

/** The sandbox a test drives. */
interface Worker {
  handlers: Map<string, (event: never) => void>
  stores: Map<string, FakeCache>
  skippedWaiting: () => boolean
  claimed: () => boolean
}

/**
 * Load the worker into a sandbox with fake platform APIs.
 * @param doFetch - the fetch implementation the worker will see.
 * @returns handles for driving and inspecting it.
 */
async function loadWorker(doFetch: (input: unknown) => Promise<Response>, release = build,
  stores = new Map<string, FakeCache>()): Promise<Worker> {
  const source = (await readFile(swPath, 'utf8')).replace('const BUILD = null', 'const BUILD = ' + JSON.stringify(release))
  const handlers = new Map<string, (event: never) => void>()
  let skipped = false
  let claimed = false

  const cachesApi = {
    async open(name: string) {
      let store = stores.get(name)
      if (store === undefined) {
        store = new FakeCache(doFetch)
        stores.set(name, store)
      }
      return store
    },
    async keys() {
      return [...stores.keys()]
    },
    async delete(name: string) {
      return stores.delete(name)
    },
  }

  const sandbox = {
    console,
    URL,
    Promise,
    Response,
    fetch: doFetch,
    caches: cachesApi,
    self: {
      registration: { scope },
      addEventListener(type: string, handler: (event: never) => void) {
        handlers.set(type, handler)
      },
      async skipWaiting() {
        skipped = true
      },
      clients: {
        async claim() {
          claimed = true
        },
      },
    },
  }

  vm.createContext(sandbox)
  vm.runInContext(source, sandbox)

  return {
    handlers,
    stores,
    skippedWaiting: () => skipped,
    claimed: () => claimed,
  }
}

/**
 * Run a lifecycle handler to completion.
 * @param worker - the loaded worker.
 * @param type - the event type.
 */
async function lifecycle(worker: Worker, type: 'install' | 'activate'): Promise<void> {
  const handler = worker.handlers.get(type)
  assert.ok(handler, `no ${type} handler was registered`)
  const waited: Array<Promise<unknown>> = []
  ;(handler as (event: unknown) => void)({
    waitUntil: (promise: Promise<unknown>) => waited.push(promise),
  })
  await Promise.all(waited)
}

/**
 * Dispatch a fetch event.
 * @param worker - the loaded worker.
 * @param request - the request to dispatch.
 * @returns the response the worker claimed, or undefined when it declined.
 */
async function dispatch(worker: Worker, request: FakeRequest): Promise<Response | undefined> {
  const handler = worker.handlers.get('fetch')
  assert.ok(handler, 'no fetch handler was registered')
  let claimed: Promise<Response> | undefined
  ;(handler as (event: unknown) => void)({
    request,
    respondWith: (promise: Promise<Response>) => {
      claimed = promise
    },
  })
  return claimed === undefined ? undefined : await claimed
}

/**
 * A fetch that can be cut, counting its calls.
 * @returns the implementation and its state.
 */
function controllableFetch(): {
  impl: (input: unknown) => Promise<Response>
  online: (value: boolean) => void
  calls: string[]
} {
  let online = true
  const calls: string[] = []
  return {
    calls,
    online: (value: boolean) => {
      online = value
    },
    impl: async (input: unknown) => {
      const url = typeof input === 'string' ? input : String((input as FakeRequest).url)
      calls.push(url)
      if (!online) throw new TypeError('fetch failed')
      return new Response(`body:${url}`, { status: 200 })
    },
  }
}

describe('service worker', () => {
  it('precaches the shell on install and takes over immediately', async () => {
    const net = controllableFetch()
    const worker = await loadWorker(net.impl)
    await lifecycle(worker, 'install')

    assert.equal(worker.skippedWaiting(), true, 'a fix must be able to reach a stuck user')
    const cache = worker.stores.get(cacheName)
    assert.ok(cache)
    assert.deepEqual(
      [...cache.entries.keys()].sort(),
      build.assets.map(path => new URL(path, scope).href).sort(),
    )
  })

  it('only removes outdated caches owned by this app on activate', async () => {
    const net = controllableFetch()
    const worker = await loadWorker(net.impl)
    await lifecycle(worker, 'install')
    // An older shell, and a cache belonging to something else entirely.
    worker.stores.set('flomo-shell-v2', new FakeCache(net.impl))
    worker.stores.set('flomo-shell:/flomo-web/:old', new FakeCache(net.impl))
    worker.stores.set('flomo-shell:/other/:old', new FakeCache(net.impl))
    worker.stores.set('some-other-app', new FakeCache(net.impl))

    await lifecycle(worker, 'activate')

    assert.equal(worker.claimed(), true)
    assert.deepEqual(
      [...worker.stores.keys()],
      [cacheName, 'flomo-shell:/other/:old', 'some-other-app'],
    )
  })

  it('reuses unchanged files, preserves old pages and retires obsolete chunks after another release', async () => {
    const net = controllableFetch()
    const old = await loadWorker(net.impl)
    await lifecycle(old, 'install')
    await lifecycle(old, 'activate')
    const lazy = scope + 'assets/lazy-abc12345.js'
    const entry = scope + 'assets/index-abc12345.js'
    await dispatch(old, makeRequest(lazy))
    net.calls.length = 0
    const changed = './assets/index-changed1.js'
    const next = { ...build, version: 'next', assets: [changed, build.assets[1]!], files: [changed, ...build.files.slice(1)] }
    const second = await loadWorker(net.impl, next, old.stores)
    await lifecycle(second, 'install')
    await lifecycle(second, 'activate')
    assert.deepEqual(net.calls, [new URL(changed, scope).href])
    net.online(false)
    assert.equal(await (await dispatch(second, makeRequest(entry)))?.text(), 'body:' + entry)
    assert.equal(await (await dispatch(second, makeRequest(lazy)))?.text(), 'body:' + lazy)
    const third = await loadWorker(net.impl, { ...next, version: 'third' }, old.stores)
    await lifecycle(third, 'install')
    await lifecycle(third, 'activate')
    assert.ok(!old.stores.get(cacheName)?.entries.has(entry))
    assert.equal(await (await dispatch(third, makeRequest(lazy)))?.text(), 'body:' + lazy)
    assert.equal(net.calls.length, 1)
  })

  it('migrates the previous per-release cache without importing unrelated files', async () => {
    const net = controllableFetch()
    const worker = await loadWorker(net.impl)
    const old = new FakeCache(net.impl)
    worker.stores.set('flomo-shell:/flomo-web/:old', old)
    const lazy = scope + 'assets/lazy-abc12345.js'
    const other = ORIGIN + '/other/assets/test-abc12345.js'
    await old.addAll([lazy, other, scope + 'manifest.webmanifest', ...build.assets.map(path => new URL(path, scope).href)])
    net.online(false)
    await lifecycle(worker, 'install')
    await lifecycle(worker, 'activate')
    assert.equal(await (await dispatch(worker, makeRequest(lazy)))?.text(), 'body:' + lazy)
    assert.ok(!worker.stores.get(cacheName)?.entries.has(other))
    assert.ok(!worker.stores.get(cacheName)?.entries.has(scope + 'manifest.webmanifest'))
  })

  it('loads navigation and entry locally without starting a network request', async () => {
    const net = controllableFetch()
    const worker = await loadWorker(net.impl)
    await lifecycle(worker, 'install')
    net.calls.length = 0
    net.online(false)
    for (const url of [scope, scope + 'index.html', scope + '?code=example&state=demo', scope + '?text=test']) {
      const response = await dispatch(worker, makeRequest(url, 'navigate'))
      assert.equal(response?.headers.get('content-type'), 'text/html; charset=utf-8')
      assert.equal(await response?.text(), build.html)
    }
    const entry = scope + 'assets/index-abc12345.js'
    assert.equal(await (await dispatch(worker, makeRequest(entry)))?.text(), 'body:' + entry)
    assert.deepEqual(net.calls, [])
    assert.equal(worker.stores.get(cacheName)?.entries.size, build.assets.length)
  })

  it('does not activate a partial update when a required asset is missing', async () => {
    const worker = await loadWorker(async url =>
      String(url).endsWith('.css') ? new Response('', { status: 404 }) : new Response('ok'))
    await assert.rejects(() => lifecycle(worker, 'install'), /add failed/)
    assert.equal(worker.skippedWaiting(), false)
    assert.equal(worker.stores.get(cacheName)?.entries.size, 0)
  })

  it('serves a hashed asset from the cache without touching the network', async () => {
    const net = controllableFetch()
    const worker = await loadWorker(net.impl)
    const asset = `${scope}assets/lazy-abc12345.js`

    const first = await dispatch(worker, makeRequest(asset))
    assert.ok(first, 'the asset must be answered')
    assert.equal(net.calls.filter((url) => url === asset).length, 1)

    const second = await dispatch(worker, makeRequest(asset))
    assert.ok(second)
    assert.equal(
      net.calls.filter((url) => url === asset).length,
      1,
      'a content-hashed URL never needs a second fetch',
    )
  })

  it('ignores unrelated URLs and never caches query strings as asset keys', async () => {
    const net = controllableFetch()
    const worker = await loadWorker(net.impl)
    for (const url of [
      ORIGIN + '/other/', scope + 'other.html', scope + 'sw.js', scope + 'assets/index-abc12345.js?x=1',
    ]) {
      assert.equal(await dispatch(worker, makeRequest(url, 'navigate')), undefined)
    }
    assert.deepEqual(net.calls, [])
  })

  it('never intercepts a cross-origin request', async () => {
    const net = controllableFetch()
    const worker = await loadWorker(net.impl)
    await lifecycle(worker, 'install')

    // The vault lives here. Caching API responses would fight the core's own
    // ciphertext cache and produce stale reads.
    const response = await dispatch(
      worker,
      makeRequest('https://api.github.com/repos/me/flomo-data/contents/vault.json'),
    )
    assert.equal(response, undefined, 'the worker must decline, not answer')
  })

  it('never intercepts a non-GET request', async () => {
    const net = controllableFetch()
    const worker = await loadWorker(net.impl)
    await lifecycle(worker, 'install')

    const response = await dispatch(
      worker,
      makeRequest(`${scope}assets/index-abc12345.js`, 'cors', 'POST'),
    )
    assert.equal(response, undefined)
  })

  it('serves a successful network response even when runtime caching fails', async () => {
    const net = controllableFetch()
    const worker = await loadWorker(net.impl)
    const cache = new FakeCache(net.impl)
    cache.put = async () => { throw new Error('quota') }
    worker.stores.set(cacheName, cache)
    const entry = scope + 'assets/other-abc12345.js'
    assert.equal(await (await dispatch(worker, makeRequest(entry)))?.text(), 'body:' + entry)
  })
})
