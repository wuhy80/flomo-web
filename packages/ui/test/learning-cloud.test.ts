import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { it } from 'node:test'
import { FlomoVault, lessonMemo, parseLesson, parseMemosJson, readingOf, withReflection } from '@flomo/core'
import { MemoryStore } from '@flomo/core/testing'
import { CHANNEL_FILE, CHANNEL_FORMAT, encryptEdition, parseChannel, readerKey, decryptEdition } from '../../core/src/learning-delivery.ts'
import { archiveLessons } from '../src/learning-inbox.ts'
import { receiveCloud } from '../src/learning-cloud.ts'
import type { FlomoSession } from '../src/session.ts'

const sample = parseLesson(readFileSync(new URL('../src/learning-example.json', import.meta.url), 'utf8'))
const webp = 'UklGRh4AAABXRUJQVlA4TBEAAAAvH0AEAAdQskrUqP+BiOh/AAA='
const figure = { after: 1, caption: '图解顾客的等待时间', webp, credit: '原创示意图' }
const photo = { ...figure, after: 2, credit: '摄影作者', url: 'https://example.org/original', license: 'CC0',
  licenseUrl: 'https://creativecommons.org/publicdomain/zero/1.0/' }
const issue = parseLesson(JSON.stringify({ ...sample, date: '2025-10-12', illustrations: [figure, photo] }))
const signal = new AbortController().signal

async function fixture() {
  const store = new MemoryStore()
  const { vault } = await FlomoVault.create(store, 'demo')
  const session = {
    getSnapshot: () => ({ status: 'unlocked', memos: vault.all(), trashed: vault.trashed() }),
    addImage: (bytes: Uint8Array, type: string) => vault.addImage(bytes, type),
    edit: (id: string, value: string) => vault.edit(id, value),
    save: () => vault.flush(),
    async importJson(text: string) {
      vault.merge(parseMemosJson(text).memos)
      await vault.flush()
    },
  } as unknown as FlomoSession
  return { store, vault, session }
}

it('rejects external image payloads, misplaced figures and missing credit information', () => {
  for (const entry of [{ ...figure, after: 0 }, { ...figure, after: 100 }, { ...figure, webp: 'https://example.org/pic' },
    { ...figure, webp: 'YWJj' }, { ...photo, url: 'http://example.org' }, { ...photo, license: undefined },
    { ...photo, licenseUrl: 'javascript:void' }, { ...photo, credit: '[img]' }]) {
    assert.throws(() => parseLesson(JSON.stringify({ ...issue, illustrations: [entry] })))
  }
  assert.throws(() => parseLesson(JSON.stringify({ ...issue, illustrations: [figure, figure] })))
})

it('pairs on request, archives sealed illustrated issues once and leaves failed deliveries queued', async () => {
  const { store, session, vault } = await fixture()
  const read = () => receiveCloud(session, vault, store, signal)
  assert.equal((await read())?.connected, false)
  const manifest = { format: CHANNEL_FORMAT, id: crypto.randomUUID(), pending: [] }
  await store.writeText(CHANNEL_FILE, JSON.stringify(manifest), { message: '' })
  await receiveCloud(session, vault, store, AbortSignal.abort())
  assert.equal(store.raw(CHANNEL_FILE), JSON.stringify(manifest))
  assert.equal((await read())?.connected, true)
  const file = (await store.readText(CHANNEL_FILE))!
  const channel = parseChannel(file.text)
  const packet = await encryptEdition(channel, issue)
  const key = await readerKey(channel, vault)
  assert.equal(key.extractable, false)
  assert.deepEqual(await decryptEdition(packet, key, channel.id, issue.date), issue)
  await assert.rejects(decryptEdition(packet, key, 'other', issue.date))
  await assert.rejects(decryptEdition(packet, key, channel.id, '2025-10-11'))
  await assert.rejects(decryptEdition(packet.replace('"ct":"', '"ct":"ABC'), key, channel.id, issue.date))
  await assert.rejects(readerKey(channel, (await fixture()).vault))
  for (const day of [issue.date, '2025-10-11']) {
    await store.writeText('learning/issues/' + day + '.json', packet, { message: '' })
  }
  const enqueue = (sha: string) => store.writeText(CHANNEL_FILE,
    JSON.stringify({ ...channel, pending: [issue.date, '2025-10-11', '2999-12-31'] }), { sha, message: '' })
  await enqueue(file.sha)
  assert.match((await read())!.message, /归档 1 篇/)
  assert.deepEqual(parseChannel(store.raw(CHANNEL_FILE)!).pending, ['2025-10-11', '2999-12-31'])
  const memo = vault.all()[0]!
  assert.equal(vault.all().length, 1)
  assert.ok(memo.content.includes('[摄影作者](https://example.org/original)'))
  assert.equal(readingOf(memo)?.quiz.length, 3)
  const refs = [...memo.content.matchAll(/!\[[^\]]+\]\(([^)]+)\)/g)].map(match => match[1]!)
  assert.equal(refs.length, 2)
  assert.equal(Buffer.from((await vault.readImage(refs[0]!)).bytes).toString('base64'), webp)
  assert.equal(memo.content.includes(webp), false)
  for (const path of store.paths()) {
    for (const token of [figure.caption, issue.concept, webp, vault.rawKeyBase64]) assert.ok(!store.raw(path)?.includes(token))
  }
  await enqueue((await store.readText(CHANNEL_FILE))!.sha)
  await read()
  assert.equal(store.paths().filter(path => path.startsWith('media/')).length, 2)
  assert.equal(vault.all().length, 1)
})

it('only adds artwork to an unchanged text edition and preserves quiz answers and deletions', async () => {
  const { session, vault, store } = await fixture()
  const memo = lessonMemo(issue)
  const feedback = { rating: '太简单' as const, answers: ['一', '', '三'] }
  const content = withReflection(readingOf(memo)!, feedback)
  vault.merge([{ ...memo, content }])
  await vault.flush()
  assert.equal((await archiveLessons(session, [issue], signal, true))?.updated, 1)
  assert.deepEqual(readingOf(vault.all()[0]!)!.feedback, feedback)
  vault.edit(memo.id, content + '\n\n手写')
  await vault.flush()
  assert.equal((await archiveLessons(session, [issue], signal, true))?.updated, 0)
  assert.equal(vault.all()[0]?.content, content + '\n\n手写')
  vault.trash(memo.id)
  await vault.flush()
  assert.equal((await archiveLessons(session, [issue], signal, true))?.added, 0)
  assert.equal(store.paths().filter(path => path.startsWith('media/')).length, 2)
})
