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

import { build as esbuildBuild } from 'esbuild'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

import { webReleases } from './scripts/releases.ts'
import { cssMinifier, minifyStyles } from '../ui/minify-styles.mjs'

/** Bind navigation HTML to the entry files it references. The browser checks
 * sw.js for updates in the background, even when navigation was fully local. */
function offlineShell(): Plugin {
  return {
    name: 'flomo-offline-shell',
    apply: 'build',
    async writeBundle({ dir }, bundle) {
      if (!dir) throw new Error('Missing web build directory')
      const worker = join(dir, 'sw.js')
      const [html, template] = await Promise.all([
        readFile(join(dir, 'index.html'), 'utf8'),
        readFile(fileURLToPath(new URL('./public/sw.js', import.meta.url)), 'utf8'),
      ])
      const files = Object.keys(bundle)
        .filter(file => /^assets\/.+-[A-Za-z0-9_-]{8,}\.(js|css|woff2?)$/.test(file))
        .sort().map(file => './' + file)
      const assets = files.filter(file => html.includes('"' + file + '"') || file.startsWith('./assets/memo-index.worker-'))
      if (!assets.length || !template.includes('const BUILD = null')) throw new Error('Invalid app shell')
      const version = createHash('sha256').update(html).update(JSON.stringify(files)).digest('hex').slice(0, 16)
      const build = JSON.stringify({ version, assets, files, html })
      await writeFile(worker, template.replace('const BUILD = null', () => 'const BUILD = ' + build))
    },
  }
}

/** The stylesheet is a string inside a TypeScript module — see docs/ARCHITECTURE.md —
 * so no CSS pipeline ever sees it and it ships with its comments and indentation.
 * In the production build, minify it in place; the source file stays as it is. */
function minifiedStyles(): Plugin {
  const root = fileURLToPath(new URL('../ui/src/', import.meta.url)).replace(/\\/g, '/')
  const minify = cssMinifier({ build: esbuildBuild })
  return {
    name: 'flomo-minify-styles',
    apply: 'build',
    enforce: 'pre',
    async transform(code, id) {
      const path = id.replace(/\\/g, '/').split('?')[0]!
      if (!path.startsWith(root) || !/^(?:styles|[\w-]+-style)\.ts$/.test(path.slice(root.length))) return null
      return { code: await minifyStyles(code, minify), map: null }
    },
  }
}

export default defineConfig({
  base: './',
  plugins: [react(), offlineShell(), minifiedStyles()],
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
    sourcemap: 'hidden',
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (/\/node_modules\/(react|react-dom|scheduler)\//.test(id)) return 'react'
          if (id.includes('/packages/core/src/')) return 'core'
          if (/\/packages\/ui\/src\/(?:styles|[\w-]+-style)\.ts$/.test(id)) return 'styles'
          // These readers and utilities are used both on the first screen and in
          // lazy views. Importing them from the entry would invalidate those
          // views every time e.g. the release log or the editor changes.
          if (/\/packages\/ui\/src\/(?:MarkdownBody|OutlineView|EditorSafety|Heatmap|AiPreferences|editor-drafts|note-tabs|views|feed-pages|download|table-grid|table-data|image-attach|textarea-edit|shortcuts|diary-review|ai-insights|archive|useRowActions)\.tsx?$/.test(id)) return 'shared'
          return undefined
        },
      },
    },
    target: 'es2022',
  },
  server: {
    port: 5273,
  },
})
