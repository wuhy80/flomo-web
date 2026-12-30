/**
 * Vite embeds the exact static entry document in this worker. Navigation can
 * return it without a network round trip. The browser checks for new workers
 * independently, and a new document only goes live with its matching assets.
 */
const BUILD = null
const scope = new URL(self.registration.scope)
const prefix = 'flomo-shell:' + scope.pathname + ':'
const cacheName = prefix + BUILD.version
const assetUrl = path => new URL(path, scope).href

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(cacheName)
    // addAll commits atomically. A missing file or full disk leaves the
    // previous worker in control, including on a slow or interrupted deploy.
    await cache.addAll(BUILD.assets.map(assetUrl))
    await self.skipWaiting()
  })())
})

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    await self.clients.claim()
    const names = await caches.keys()
    await Promise.all(names.filter(name =>
      (name.startsWith(prefix) && name !== cacheName) || /^flomo-shell-v[12]$/.test(name)
    ).map(name => caches.delete(name)))
  })())
})

async function cachedAsset(request) {
  let cache
  try {
    cache = await caches.open(cacheName)
    const cached = await cache.match(request)
    if (cached) return cached
  } catch { /* Storage unavailable. Try the online file. */ }

  const response = await fetch(request)
  if (response.ok && cache) {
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
  if (/^assets\/.+-[A-Za-z0-9_-]{8,}\.(js|css|woff2?)$/.test(path) ||
      path === 'manifest.webmanifest' || path === 'favicon-32.png' || path === 'apple-touch-icon.png') {
    event.respondWith(cachedAsset(request))
  }
})
