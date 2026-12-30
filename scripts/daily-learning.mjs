/** Publish a reviewed Codex draft to the local inbox, never to the public site.
 * Usage: node scripts/daily-learning.mjs [--list | --example | draft.json]
 */
import { readFile, readdir, mkdir, link, unlink, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { parseLesson, validLessonDay } from '../packages/core/src/learning.ts'
import { repeatedTopic, topicRecord } from '../packages/core/src/learning-history.ts'

const inbox = fileURLToPath(new URL('../output/daily-learning/', import.meta.url))
const history = join(inbox, 'history')
const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(new Date())

async function publish(path, serialized) {
  const tmp = join(inbox, randomUUID() + '.tmp')
  await writeFile(tmp, serialized, { flag: 'wx', mode: 0o600 })
  try {
    // A second run cannot replace an existing article or partially publish it.
    await link(tmp, path)
  } finally { await unlink(tmp) }
}

async function datedFiles(dir) {
  return (await readdir(dir)).filter(s => /^\d{4}-\d\d-\d\d\.json$/.test(s) && validLessonDay(s.slice(0, 10))).sort()
}
async function index(lesson) {
  const record = topicRecord(lesson)
  await publish(join(history, record.date + '.json'), JSON.stringify(record))
  return record
}

await mkdir(history, { recursive: true })
const previous = []
const indexed = new Set(await datedFiles(history))
for (const name of indexed) {
  const row = JSON.parse(await readFile(join(history, name), 'utf8'))
  if (row.date + '.json' !== name || !Array.isArray(row.fragments) || !Array.isArray(row.aliases)) {
    throw new Error('请检查历史索引 ' + name)
  }
  previous.push(row)
}
// Recover the index after an interrupted run, or when upgrading an old inbox.
for (const name of await datedFiles(inbox)) {
  if (indexed.has(name)) continue
  const lesson = parseLesson(await readFile(join(inbox, name), 'utf8'))
  if (lesson.date + '.json' !== name) throw new Error('日期与文件名不一致 · ' + name)
  previous.push(await index(lesson))
}
previous.sort((a,b) => a.date.localeCompare(b.date))

const arg = process.argv[2]
if (!arg || arg === '--list') {
  console.log(JSON.stringify({
    today, count: previous.length,
    recent: previous.slice(-30).map(({ fragments, ...meta }) => meta),
    earlierTopics: previous.slice(0, -30).map(row => [row.concept, ...row.aliases]),
  }))
} else {
  const example = new URL('../packages/ui/src/learning-example.json', import.meta.url)
  const draft = arg === '--example'
    ? JSON.stringify({ ...JSON.parse(await readFile(example, 'utf8')), date: today })
    : await readFile(arg, 'utf8')
  const lesson = parseLesson(draft)
  if (lesson.date !== today) throw new Error('需使用上海当地日期 ' + today)
  const duplicate = repeatedTopic(lesson, previous)
  if (duplicate) {
    const { date, concept } = duplicate.record
    throw new Error(duplicate.reason + ' · ' + date + ' ' + concept + '，请换一个新概念')
  }
  const path = join(inbox, today + '.json')
  const serialized = JSON.stringify(lesson, null, 2) + '\n'
  parseLesson(serialized)
  await publish(path, serialized)
  await index(lesson)
  console.log(path)
}
