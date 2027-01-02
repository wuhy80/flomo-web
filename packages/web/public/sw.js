/**
 * Vite embeds the exact static entry document in this worker. Navigation can
 * return it without a network round trip. The browser checks for new workers
 * independently, and a new document only goes live with its matching assets.
 */
const BUILD = null
const scope = new URL(self.registration.scope)
const prefix = 'flomo-shell:' + scope.pathname + ':'
// Hashed URLs identify immutable files. Sharing one cache avoids copying large
// optional chunks (e.g. diagram rendering) with every release.
const cacheName = prefix + 'assets'
const assetUrl = path => new URL(path, scope).href
const activeManifest = assetUrl('.installed-assets')
const immutable = path => /^assets\/.+-[A-Za-z0-9_-]{8,}\.(js|css|woff2?)$/.test(path)
const files = BUILD.files.map(assetUrl)
const current = new Set(files)

// Upgrade from a per-release cache. Only this registration's hashed files can
// be carried forward. Keep the old cache intact until activation succeeds.
async function migrate(cache, legacy, required) {
  const previous = []
  for (const name of legacy) {
    const old = await caches.open(name)
    for (const request of await old.keys()) {
      const url = new URL(request.url)
      if (url.search || !url.href.startsWith(scope.href) || !immutable(url.href.slice(scope.href.length))) continue
      if (required && !required.includes(url.href)) continue
      previous.push(url.href)
      if (await cache.match(request)) continue
      const saved = await old.match(request)
      if (saved?.ok) await cache.put(request, saved)
    }
  }
  return previous
}

async function legacyNames() {
  return (await caches.keys()).filter(name => name.startsWith(prefix) && name !== cacheName)
}

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(cacheName)
    // Reuse the previous shell's exact hashes. addAll atomically installs the
    // missing dependencies. No pruning or change to navigation before success.
    const urls = BUILD.assets.map(assetUrl)
    if (!await cache.match(activeManifest)) await migrate(cache, await legacyNames(), urls)
    const hits = await Promise.all(urls.map(url => cache.match(url)))
    const missing = urls.filter((_, i) => !hits[i]?.ok)
    if (missing.length) await cache.addAll(missing)
    await self.skipWaiting()
  })())
})

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    await self.clients.claim()
    try {
      const cache = await caches.open(cacheName)
      const prior = await cache.match(activeManifest)
      const legacy = await legacyNames()
      const previous = prior ? await prior.json() : await migrate(cache, legacy)
      // A document that is still open may request an old chunk after claim().
      // Retain the previous build as well as every valid lazy chunk of this one.
      const keep = new Set([...files, ...previous, activeManifest])
      await cache.put(activeManifest, new Response(JSON.stringify(files)))
      for (const request of await cache.keys()) {
        if (!keep.has(request.url)) await cache.delete(request)
      }
      const old = (await caches.keys()).filter(name => /^flomo-shell-v[12]$/.test(name))
      await Promise.all([...legacy, ...old].map(name => caches.delete(name)))
    } catch { /* Cleanup can wait until the next release if storage is busy. */ }
  })())
})

async function cachedAsset(request, hashed) {
  let cache
  try {
    cache = await caches.open(cacheName)
    const cached = await cache.match(request)
    if (cached) return cached
  } catch { /* Storage unavailable. Try the online file. */ }

  const response = await fetch(request)
  if (response.ok && cache && (!hashed || current.has(request.url))) {
    try { await cache.put(request, response.clone()) } catch { /* Best effort for lazy chunks. */ }
  }
  return response
}

self.addEventListener('fetch', event => {
  const request = event.request
  if (request.method !== 'GET') return
  const url = new URL(request.url)
  if (url.origin !== scope.origin || !url.pathname.startsWith(scope.pathname)) return
  const path = url.pathname.slice(scope.pathname.length)
  if (request.mode === 'navigate' && (path === '' || path === 'index.html')) {
    // Keep OAuth and share-target parameters in the address bar for the app
    // to consume. Never use those URLs as Cache Storage keys or fetch them.
    event.respondWith(new Response(BUILD.html, {
      headers: { 'Content-Type': 'text/html; charset=utf-8' },
    }))
    return
  }
  if (url.search) return
  const hashed = immutable(path)
  if (hashed ||
      path === 'manifest.webmanifest' || path === 'favicon-32.png' || path === 'apple-touch-icon.png') {
    event.respondWith(cachedAsset(request, hashed))
  }
})
