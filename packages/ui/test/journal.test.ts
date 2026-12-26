import assert from 'node:assert/strict'
import { it } from 'node:test'
import { unzipSync } from 'fflate'
import { addressOf, FlomoVault, nodeRef, parseTags, readOutline } from '@flomo/core'
import type { Memo } from '@flomo/core'
import { MemoryStore } from '@flomo/core/testing'
import { archiveBlob, datedNotes, exportDiaries } from '../src/journal-archive.ts'
import { diarySources } from '../src/diary-review.ts'
import { annualKeywords, annualReview, isAnniversary, diaryLine, journalDays, journalSearch, referencesTo, resolveStars, walkPool } from '../src/journal.ts'

function memo(day: string, body: string, hour = 1): Memo {
  const content = body + '\n#日记/' + day.replaceAll('-', '/')
  const createdAt = '2026-10-01T0' + hour + ':00:00.000Z'
  return { id: day + hour, createdAt, updatedAt: createdAt, tags: parseTags(content), content }
}

it('groups the calendar and walk by diary date, ignoring non-existent anniversaries and future entries', () => {
  const notes = ['2024-02-29', '2024-03-01', '2028-02-29', '2023-02-29', '2020-02-29']
    .map(day => memo(day, '散步 #户外/公园'))
  const days = journalDays(diarySources(notes))
  assert.equal(days.length, 4)
  assert.deepEqual(days.filter(d => isAnniversary(d.day, '2028-02-29')).map(d => d.day), ['2024-02-29', '2020-02-29'])
  assert.deepEqual(walkPool(notes, { year: '2024', month: '02', tag: '户外' }), [notes[0]])
  assert.equal(walkPool(notes, { year: '', month: '', tag: '户' }).length, 0)
})

it('counts tasks and keywords by day, finds notes and code, and marks ambiguous bookmarks', async () => {
  const entry = memo('2026-04-02', '- 书单 #阅读 #阅读\n  - [x] 阅读报告 <!--flomo-node:mint:' +
    encodeURIComponent('明天讨论') + '-->\n- [ ] 草稿\n```ts\nconst needle = 1\n```')
  const days = journalDays(diarySources([entry, memo('2026-04-03', '今天 #阅读'), memo('2025-04-04', '- [x] 旧事')]))
  const report = annualReview(days, '2026')
  assert.deepEqual([report.done, report.tasks, report.months[3]], [1, 2, 2])
  assert.equal(new Map(await annualKeywords(report.days, signal())).get('阅读'), 2)
  assert.deepEqual(await annualKeywords(report.days, AbortSignal.abort()), [])
  assert.equal(journalSearch(report.days, '', true)[0]?.title, '阅读报告')
  assert.equal(journalSearch(days, 'NEEDLE')[0]?.at, 3)
  assert.equal(journalSearch(days, '明天讨论')[0]?.at, 1)
  const line = diaryLine('2026-04-02', entry.content, 4)!
  assert.equal(line.at, 3)
  assert.equal(diaryLine('2026-04-02', entry.content, 6), null)
  const updated = journalDays(diarySources([memo('2026-04-02', '同名\n同名')]))
  const hit = journalSearch(updated, '同名')[0]!
  assert.equal(resolveStars(updated, [{ ...hit, at: 2 }])[0]?.stale, true)
})

it('resolves backlinks after moving an item and excludes literal examples', () => {
  const day = '2026-02-10'
  const original = addressOf(day, readOutline('- 正文').rows, 0)
  const ref = nodeRef(original)
  const source = memo('2026-02-11', ['`' + ref + '`', '```', ref, '```', '- [ ] 继续 ' + ref, '参考 ' + ref + ' ' + ref].join('\n'))
  const rows = readOutline('- 新项\n- 正文').rows
  const hits = referencesTo(addressOf(day, rows, 1), rows, [source])
  assert.deepEqual(hits.map(h => h.at), [2, 3])
})

const signal = () => new AbortController().signal
const unpack = async (blob: Blob) => unzipSync(new Uint8Array(await blob.arrayBuffer()))
const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes)

it('exports every saved diary for the month with relative links and deduplicated images', async () => {
  const img = '2026-12-24/a.jpg'
  const picture = '![](' + img + '){width=180}'
  const literal = '![](2026-12-24/missing.jpg)'
  const first = memo('2026-12-24', [picture, '`' + literal + '`', '```', literal, '```',
    '![](https://example.org/img)', '- 文字 <!--flomo-node:blue:' + encodeURIComponent('手写备注') + '-->'].join('\n'))
  const second = { ...memo('2026-12-24', '另存一篇', 2), images: [img] }
  const notes = datedNotes([second, memo('2026-11-24', '上月'), first], '2026-12')
  let calls = 0
  const zip = await archiveBlob(w => exportDiaries(notes, true, async ref => {
    assert.equal(ref, img)
    calls++
    return { mime: 'image/webp', bytes: new Uint8Array([10, 20, 30]) }
  }, w), () => {}, signal())
  const files = await unpack(zip)
  assert.equal(calls, 1)
  assert.equal(Object.keys(files).length, 4)
  assert.match(decode(files['目录.md']!), /2026-12-24-2.md/)
  const text = decode(files['2026-12-24.md']!)
  assert.ok(text.includes('![](images/0001.webp){width=180}'))
  assert.ok(text.includes('https://example.org/img') && text.includes(literal))
  assert.ok(!text.includes('#日记/') && text.includes('手写备注'))
  assert.ok(decode(files['2026-12-24-2.md']!).includes('![附件](images/0001.webp)'))
  assert.deepEqual([...files['images/0001.webp']!], [10, 20, 30])
})

it('never offers an incomplete archive after cancellation or a missing attachment', async () => {
  const notes = datedNotes([memo('2026-01-02', '![](2026-01-02/absent.jpg)')], '')
  const build = (s: AbortSignal) => archiveBlob(w => exportDiaries(notes, true,
    async () => { throw Error('missing') }, w), () => {}, s)
  await assert.rejects(build(signal()), /missing/)
  await assert.rejects(build(AbortSignal.abort()), { name: 'AbortError' })
})

it('restores an encrypted repository and colliding bucket pictures without touching the original', async () => {
  const store = new MemoryStore()
  const { vault } = await FlomoVault.create(store, 'pw', 1000)
  const day = '2026-12-25'
  const local = await vault.addImage(new Uint8Array([1]), 'image/png', day)
  let payload: Uint8Array | undefined
  vault.attachMediaStore({
    async put(_d, _name, bytes) { payload = bytes; return 'r2/' + local },
    async get() { return payload! },
  })
  const remote = await vault.addImage(new Uint8Array([2]), 'image/webp', day)
  const note = vault.add('- 隐私正文 ![](' + remote + ')', undefined, 'outline')
  vault.pin(note.id)
  vault.trash(vault.add('回收内容', [local]).id)
  vault.addTag('手动标签')
  const task = vault.addTodo('单独待办')
  vault.updateTodo(task.id, { plan: day, time: '09:00', remind: true, project: '备份',
    tags: ['文档'], repeat: { unit: 'week', every: 2 } })
  vault.removeTodo(vault.addTodo('待办回收站', task.id).id)
  await vault.flush()
  const original = vault.all()
  const files = await unpack(await archiveBlob(w => vault.backup(w), () => {}, signal()))
  assert.equal(vault.hasPendingWrites, false)
  assert.deepEqual(vault.all(), original)
  const copy = new MemoryStore()
  for (const [path, bytes] of Object.entries(files)) {
    assert.doesNotMatch(decode(bytes), /隐私正文|回收内容|手动标签|单独待办|待办回收站/)
    if (path.startsWith('media/')) await copy.writeBlob(path, bytes, { message: 'restore' })
    else await copy.writeText(path, decode(bytes), { message: 'restore' })
  }
  const restored = await FlomoVault.open(copy, 'pw')
  await restored.loadAll()
  assert.deepEqual(restored.todos(), vault.todos())
  assert.deepEqual(restored.todoTrash(), vault.todoTrash())
  assert.deepEqual(restored.addedTags(), ['手动标签'])
  assert.deepEqual(restored.trashed(), vault.trashed())
  const renamed = local.replace('/', '/flomo-r2-0-')
  assert.deepEqual(restored.all(), [{ ...original[0], content: note.content.replace(remote, renamed) }])
  assert.deepEqual(addressOf(day, readOutline(restored.all()[0]!.content).rows, 0),
    addressOf(day, readOutline(note.content).rows, 0))
  assert.deepEqual([...(await restored.readImage(renamed)).bytes], [2])
  assert.deepEqual([...(await restored.readImage(local)).bytes], [1])
})
