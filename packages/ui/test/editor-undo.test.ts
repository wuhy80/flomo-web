import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { EditorUndo, MarkdownUndo, type TextStep } from '../src/editor-undo.ts'

const step = (value: string, start = value.length, end = start): TextStep =>
  ({ value, start, end, direction: start === end ? 'none' : 'backward' })

test('typing, selection replacement, composition and formatting keep separate undo points', () => {
  const log = new MarkdownUndo(step(''))
  log.record(step(''), step('a'), 'insertText', 10)
  log.record(step('a'), step('ab'), 'insertText', 200)
  log.record(step('ab'), step('abc'), 'insertText', 1200)
  log.record(step('abc', 1, 3), step('an'), 'insertCompositionText', 1250)
  log.record(step('an'), step('a你'), 'insertCompositionText', 2400)
  log.separate()
  log.record(step('a你'), step('a你好'), 'insertCompositionText', 2500)
  log.record(step('a你好', 1, 3), step('a**你好**', 3, 5), 'insertReplacementText', 2505)
  assert.deepEqual(log.state.undo, [step(''), step('ab'), step('abc', 1, 3), step('a你'), step('a你好', 1, 3)])
  assert.deepEqual(log.move(false, log.state.frame), step('a你好', 1, 3))
  assert.deepEqual(log.move(true, log.state.frame), step('a**你好**', 3, 5))
})

test('note timelines resume by exact body and preserve redo until the next input', () => {
  const cache = new EditorUndo()
  const first = new MarkdownUndo(step('一'))
  first.record(step('一'), step('一二'), 'insertText', 10)
  first.move(false, step('一二'))
  cache.remember('memo:1', first.state)
  assert.equal(cache.resume('diary:1', '一'), undefined)
  assert.equal(cache.resume('memo:1', '外部修改'), undefined)
  const prior = cache.resume('memo:1', '一')
  assert.ok(prior?.mode === 'markdown')
  const opened = new MarkdownUndo(step('一'), prior)
  assert.deepEqual(opened.move(true, step('一')), step('一二'))
  opened.move(false, opened.state.frame)
  opened.record(step('一'), step('一三'), 'insertText', 30)
  assert.equal(opened.move(true, step('一三')), undefined)
  cache.remember('memo:1', opened.state)
  cache.drop('memo:1')
  assert.equal(cache.resume('memo:1', '一三'), undefined)
  cache.remember('memo:1', opened.state)
  cache.clear()
  assert.equal(cache.resume('memo:1', '一三'), undefined)
})

test('browser history events can return past multiple mirrored edits', () => {
  const log = new MarkdownUndo(step(''))
  log.record(step(''), step('A'), 'insertText', 10)
  log.record(step('A'), step('AB'), 'insertText', 2010)
  log.record(step('AB'), step(''), 'historyUndo', 2020)
  assert.equal(log.state.undo.length, 0)
  assert.deepEqual(log.move(true, step('')), step('AB'))
})

test('cache limits retained text, steps and inactive notes', () => {
  const cache = new EditorUndo()
  const log = new MarkdownUndo(step(''))
  for (let i = 1; i <= 100; ++i) log.record(log.state.frame, step(String(i)), 'insertFromPaste', i)
  cache.remember('0', log.state)
  assert.equal(log.state.undo.length, 80)
  assert.equal(log.state.undo[0]?.value, '20')
  for (let i = 1; i <= 24; ++i) cache.remember(String(i), log.state)
  assert.equal(cache.resume('0', '100'), undefined)
  assert.ok(cache.resume('24', '100'))
  for (let i = 0; i < 4; ++i) {
    const body = '字'.repeat(1_600_000) + i
    const note = new MarkdownUndo(step(body))
    note.record(step(body), step(body + '尾'), 'insertText', 0)
    cache.remember('note:' + i, note.state)
    assert.ok(cache.resume('note:' + i, body + '尾'))
  }
  assert.equal(cache.resume('note:0', '字'.repeat(1_600_000) + '0尾'), undefined)
  const huge = step('字'.repeat(2_100_000))
  const big = new MarkdownUndo(huge)
  big.record(huge, step(huge.value + '尾'), 'insertText', 0)
  cache.remember('large', big.state)
  assert.equal(cache.resume('large', big.state.frame.value), undefined)
  assert.equal(big.move(false, big.state.frame), huge)
})
