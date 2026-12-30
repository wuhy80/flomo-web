/** End-to-end delivery on an encrypted demo repository. No live API or user data. */
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { openApp } from './harness.mjs'
import { dayOf, parseLesson } from '../../core/src/index.ts'
import { CHANNEL_FILE, CHANNEL_FORMAT, encryptEdition, parseChannel } from '../../core/src/learning-delivery.ts'

const encode = text => Buffer.from(text).toString('base64')
const wrap = (path, text) => ({ path, sha: crypto.randomUUID(), body: JSON.stringify({ content: encode(text) }) })
const decode = write => Buffer.from(JSON.parse(write.body).content, 'base64').toString()
const setup = wrap(CHANNEL_FILE, JSON.stringify({ format: CHANNEL_FORMAT, id: crypto.randomUUID(), pending: [] }))
const app = await openApp(process.argv[2] ?? 'http://127.0.0.1:5273/', {
  width: 1280, height: 960,
  init: `if (!window.__flomoWrites.length) window.__flomoWrites.push(${JSON.stringify(setup)})`,
})
try {
  await app.unlock()
  await app.waitFor('window.__flomoWrites.length >= 2', 'background registration after unlock')
  const registered = (await app.writes()).findLast(w => w.path === CHANNEL_FILE)
  const channel = parseChannel(decode(registered))
  assert.ok(channel.receiver)
  const today = dayOf(new Date())
  const tiny = 'UklGRh4AAABXRUJQVlA4TBEAAAAvH0AEAAdQskrUqP+BiOh/AAA='
  const figures = [1, 2].map(after => ({ after, caption: '配图 ' + after, credit: '原创示意图', webp: tiny }))
  const source = JSON.parse(await readFile(new URL('../../ui/src/learning-example.json', import.meta.url), 'utf8'))
  const lesson = parseLesson(JSON.stringify({ ...source, date: today, illustrations: figures }))
  const doc = wrap('learning/issues/' + today + '.json', await encryptEdition(channel, lesson))
  const queued = wrap(CHANNEL_FILE, JSON.stringify({ ...channel, pending: [today] }))
  await app.evaluate(`window.__flomoWrites.push(${JSON.stringify(doc)},${JSON.stringify(queued)})`)
  await app.clickLabel('每日认知')
  await app.waitFor('!!document.querySelector(".lr-paper .fl-md-img")', 'an encrypted image in the reader')
  await app.waitFor('document.querySelectorAll(".lr-paper .fl-md-img").length === 2', 'two decrypted illustrations')
  await app.waitFor('[...document.querySelectorAll(".lr-paper img")].every(i => i.naturalWidth && i.src.startsWith("blob:"))', 'local images')
  assert.ok(!await app.evaluate('document.body.innerText.includes("连接收件夹")'))
  const saved = await app.writes()
  assert.equal(saved.filter(w => w.path.startsWith('media/')).length, 2)
  assert.deepEqual(parseChannel(decode(saved.findLast(w => w.path === CHANNEL_FILE))).pending, [])
  for (const write of saved) {
    for (const forbidden of [lesson.title, lesson.concept, tiny]) assert.ok(!decode(write).includes(forbidden))
  }
  await app.clickLabel('推送设置')
  await app.clickLabel('检查更新')
  assert.equal((await app.writes()).length, saved.length)
  await app.cdp.send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 1, mobile: true })
  await app.clickLabel('收起设置')
  assert.ok(await app.evaluate('document.querySelector(".lr-root").scrollWidth <= innerWidth'))
  await app.clickLabel('刚刚好')
  await app.clickLabel('保存自测')
  await app.waitFor('document.body.innerText.includes("自测记录已保存")', 'quiz saved')
  const before = await app.evaluate('performance.timeOrigin')
  await app.cdp.send('Page.reload')
  await app.waitFor(`performance.timeOrigin !== ${before} && !!document.querySelector(".lr-paper .fl-md-img")`, 'illustrated archive on reload')
  assert.ok(await app.evaluate('!!document.querySelector(".lr-quiz [aria-pressed=true]")'))
  console.log('Learning: pairing, encrypted delivery, images, deduplication, mobile layout, feedback and reload passed')
} finally { app.close() }
