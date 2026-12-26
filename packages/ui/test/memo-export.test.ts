import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { memoFilename, printStyles } from '../src/memo-export.ts'

describe('single memo export', () => {
  it('uses timestamps only with the date option and never uses the memo title in filenames', () => {
    const date = new Date(2026, 1, 3, 14, 30).toISOString()
    assert.equal(memoFilename(date, 'png'), 'flomo-2026-02-03-1430.png')
    assert.equal(memoFilename(undefined, 'zip'), 'flomo-note.zip')
    assert.equal(memoFilename(undefined, 'pdf'), 'flomo-note.pdf')
  })
  it('selects the requested paper and keeps the print rules outside the host', () => {
    for (const size of ['A4', 'Letter'] as const) {
      const sheet = printStyles(size)
      assert.ok(sheet.includes('size: ' + size + ';'))
      assert.ok(sheet.includes('counter(pages)'))
      assert.ok(sheet.includes('table-header-group'))
    }
  })
})
