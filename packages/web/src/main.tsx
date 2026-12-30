/**
 * Browser entry point.
 *
 * @module @flomo/web/main
 */

import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'

import { loadTodoView } from '@flomo/ui'
import { App } from './App.tsx'

const container = document.getElementById('root')
if (!container) throw new Error('缺少 #root 容器。')

// Registered only in a production build: a service worker in development fights
// Vite's own module graph and makes hot reload unreliable.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  // Register without waiting for unrelated load events. Each build has a new
  // worker whose complete shell becomes available on the next navigation.
  void navigator.serviceWorker
    .register('./sw.js', { scope: './', updateViaCache: 'none' })
    .then(async () => {
      // Give the worker a chance to cache the planner for offline use after
      // the first screen has loaded. Skip speculative traffic on Save-Data.
      const net = navigator as Navigator & { connection?: { saveData?: boolean } }
      if (net.connection?.saveData) return
      await navigator.serviceWorker.ready
      const cachePlanner = () => { void loadTodoView().catch(() => {}) }
      if (typeof requestIdleCallback === 'function') requestIdleCallback(cachePlanner)
      else setTimeout(cachePlanner, 3000)
    })
    .catch((error: unknown) => {
      console.warn('[flomo] service worker registration failed:', error)
    })
}

createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
