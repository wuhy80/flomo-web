import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { describe, it } from 'node:test'
import { build } from 'esbuild'
import { cssMinifier, minifyStyles } from '../../ui/minify-styles.mjs'

const root = new URL('../../ui/src/', import.meta.url)

describe('production styles', () => {
  it('minifies each stylesheet while preserving the export and concatenation order', async () => {
    const styles = (await readdir(root)).filter(file => /^(?:styles|[\w-]+-style)\.ts$/.test(file))
    assert.ok(styles.length >= 6)
    const minify = cssMinifier({ build })
    for (const file of styles) {
      const source = await readFile(new URL(file, root), 'utf8')
      const result = await minifyStyles(source, minify)
      const declaration = /^export const [A-Z_]+_CSS = /m.exec(source)![0]
      assert.ok(result.includes(declaration + '"'), file)
      assert.ok(result.length < source.length, file)
      assert.ok(result.endsWith(source.slice(source.indexOf('\n`') + 2)), file)
    }
  })

  it('skips dynamic templates and unrelated modules', async () => {
    for (const source of ['export const NOTE_CSS = `${fn()}\n`', 'export const MESSAGE = `text\n`',
      'export const NOTE_CSS = `broken']) {
      assert.equal(await minifyStyles(source, async () => 'changed'), source)
    }
  })
})
