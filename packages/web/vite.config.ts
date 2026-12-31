/**
 * Vite configuration for the flomo-sim web app.
 *
 * `@flomo/core` and `@flomo/ui` ship raw TypeScript rather than build output,
 * so they are aliased straight at their source entry points. That keeps the
 * monorepo free of a build-ordering problem: nothing has to be compiled before
 * the app can be compiled.
 *
 * `base: './'` produces relative asset URLs, which is what lets the same build
 * work both at a domain root and under a GitHub Pages project path such as
 * `/flomo-web/`.
 */

import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { webReleases } from './scripts/releases.ts'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

/** Bind navigation HTML to the entry files it references. The browser checks
 * sw.js for updates in the background, even when navigation was fully local. */
function offlineShell(): Plugin {
  return {
    name: 'flomo-offline-shell',
    apply: 'build',
    async writeBundle({ dir }) {
      if (!dir) throw new Error('Missing web build directory')
      const worker = join(dir, 'sw.js')
      const [html, template] = await Promise.all([
        readFile(join(dir, 'index.html'), 'utf8'),
        readFile(fileURLToPath(new URL('./public/sw.js', import.meta.url)), 'utf8'),
      ])
      const assets = [...html.matchAll(/(?:src|href)="(\.\/assets\/[^"]+\.(?:js|css))"/g)].map(m => m[1]!)
      if (!assets.length || !template.includes('const BUILD = null')) throw new Error('Invalid app shell')
      const version = createHash('sha256').update(html).digest('hex').slice(0, 16)
      const build = JSON.stringify({ version, assets, html })
      await writeFile(worker, template.replace('const BUILD = null', () => 'const BUILD = ' + build))
    },
  }
}

export default defineConfig({
  base: './',
  plugins: [react(), offlineShell()],
  define: {
    __FLOMO_RELEASES__: JSON.stringify(webReleases(fileURLToPath(new URL('../../', import.meta.url)))),
  },
  resolve: {
    alias: {
      '@flomo/core': fileURLToPath(new URL('../core/src/index.ts', import.meta.url)),
      '@flomo/ui': fileURLToPath(new URL('../ui/src/index.ts', import.meta.url)),
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: true,
    target: 'es2022',
  },
  server: {
    port: 5273,
  },
})
