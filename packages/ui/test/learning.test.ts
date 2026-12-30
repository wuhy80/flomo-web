import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import {
  dayOf, FlomoVault, lessonDay, lessonMemo, parseLesson, parseMemosJson, parseTags, readingOf, readings,
  recentReadings, validLessonDay, withReflection, type Memo,
} from '@flomo/core'
import { repeatedTopic, topicRecord } from '../../core/src/learning-history.ts'
import { MemoryStore } from '@flomo/core/testing'
import { folderFiles, inboxFileDay, learningHints, readIssues, receiveIssues, type Inbox } from '../src/learning-inbox.ts'
import type { FlomoSession } from '../src/session.ts'

const sample = parseLesson(readFileSync(new URL('../src/learning-example.json', import.meta.url), 'utf8'))
const issue = { ...sample, date: '2025-10-12' }
const memo = lessonMemo(issue)
const article = readingOf(memo)!
const file = (day: string, name = day + '.json') => new File([JSON.stringify({ ...issue, date: day })], name)
const signal = new AbortController().signal

describe('每日认知文稿', () => {
  it('indexes only the two expected tags and derives the stable daily id', () => {
    assert.equal(memo.id, 'learning-2025-10-12')
    assert.equal(dayOf(memo.createdAt), issue.date)
    assert.equal(memo.editorMode, 'markdown')
    assert.deepEqual(memo.tags, ['每日认知/2025/10/12', '认知领域/运筹学'])
    assert.equal(article.domain, issue.domain)
    assert.equal(article.concept, issue.concept)
    assert.deepEqual(article.quiz, issue.quiz)
    assert.ok(article.body.includes(issue.sources[0]!.url))
    assert.ok(!article.body.includes('参考思路'))
  })
  it('only accepts real local dates with exact inbox filenames', () => {
    assert.ok(validLessonDay('2024-02-29'))
    for (const name of ['2025-02-29.json', '2025-11-31.json', 'profile.json', '2025-03-31.json.bak', '1.json']) {
      assert.equal(inboxFileDay(name), undefined)
    }
    for (const tag of ['每日认知/2026','每日认知/2025/02/29','每日认知/2024-02-29','日记/2025/10/12']) {
      assert.equal(lessonDay({ tags: [tag] }), undefined)
    }
  })
  it('rejects malformed or unsafe lessons before they can become notes', () => {
    const [a, b] = issue.sources
    for (const override of [
      { format: 'other' }, { date: '2026-02-29' }, { title: '## no' }, { domain: '日记/2025/01/01' },
      { quiz: [] }, { sections: [null, null] }, { lead: '![tracker](https://images.invalid)' },
      { concept: 'Word\n#日记/2025/01/01' }, { sources: [a, a] },
      ...['http://example.org', 'javascript:alert(1)', 'https://user:pass@example.org', 'https://example.org/a)![x](pic'].map(url =>
        ({ sources: [a, { ...b, url }] })),
    ]) assert.throws(() => parseLesson(JSON.stringify({ ...issue, ...override })))
  })
  it('preserves multiline answers and keeps only the most recent feedback', () => {
    const feedback = { rating: '有点难' as const, answers: ['某个想法\n\n另一行', '', ''] }
    const saved = readingOf({ ...memo, content: withReflection(article, feedback) })!
    assert.deepEqual(saved.feedback, feedback)
    const next = withReflection(saved, { rating: '刚刚好', answers: ['示例', '', '第二次'] })
    assert.equal(next.split('## 我的自测记录').length, 2)
    assert.equal(readingOf({ ...memo, content: next })?.feedback?.answers[2], '第二次')
    const edited = readingOf({ ...memo, content: next + '\n\n我在正文追加了心得' })!
    assert.equal(edited.quiz.length, 0)
    assert.match(edited.body, /追加了心得/)
    assert.throws(() => withReflection(edited, feedback))
  })
  it('keeps the last seven calendar days across year boundaries', () => {
    const days = ['2026-12-26', '2026-12-27', '2027-01-01', '2027-01-02', '2027-01-03']
    const rows = readings(days.map(date => lessonMemo({ ...issue, date })))
    assert.deepEqual(recentReadings(rows, '2027-01-02').map(r => r.day), ['2027-01-02','2027-01-01','2026-12-27'])
  })
  it('exposes only opt-in keywords and difficulty in the profile', () => {
    const content = '私人正文 #日记/2025/10/12 #阅读 [[排队]]'
    const data = learningHints([{ ...memo, tags: parseTags(content), content },
      { ...memo, content: withReflection(article, { rating: '太简单', answers: ['私人答案', '', ''] }) }])
    assert.deepEqual(data, { interests: ['阅读', '排队'], recent: [{ concept: issue.concept, rating: '太简单' }] })
  })
})

describe('跨期选题查重', () => {
  const history = [topicRecord(issue)]
  const next = { ...issue, date: '2026-12-31', title: '一条队伍能解释什么', aliases: [] }

  it('detects normalized titles and bilingual aliases in either direction, even without the old file', () => {
    assert.equal(repeatedTopic({ ...next, title: issue.title.replace('？', '!') }, history)?.reason, '标题重复')
    assert.equal(repeatedTopic({ ...next, concept: "LITTLE'S LAW" }, history)?.reason, '概念或别名重复')
    assert.equal(repeatedTopic({ ...next, concept: '另一个名字', aliases: ['利特尔 法则'] }, history)?.reason, '概念或别名重复')
  })
  it('blocks retitled near copies without blocking new articles in the same field', () => {
    const different = { ...next, concept: '排队优先级' }
    const sections = issue.sections.map(s => ({ ...s, body: '换一种问法。' + s.body.replaceAll('小票', '订单') }))
    assert.equal(repeatedTopic({ ...different, sections }, history)?.reason, '正文与往期高度相似')
    assert.equal(repeatedTopic({ ...different, sections: [{ heading: '引言', body: '等待时间的分布与优先级机制' }] }, history), undefined)
  })
})

describe('每日认知收件', () => {
  it('skips profiles, known dates, future articles and directories without reading them', async () => {
    const names = ['profile.json', '2025-10-11.json', '2025-10-12.json', '2025-10-13.json']
    const opened: string[] = []
    const fake = {
      queryPermission: async () => 'granted',
      async *entries() {
        yield ['2025-10-10.json', { kind: 'directory' }]
        for (const name of names) yield [name, { kind: 'file', getFile() { opened.push(name); return file(name.slice(0, 10)) } }]
      },
    } as unknown as Inbox
    const files = await folderFiles(fake, new Set(['2025-10-11']), issue.date)
    assert.deepEqual(opened, ['2025-10-12.json'])
    assert.equal(files.length, 1)
  })
  it('isolates invalid files and rejects future or inconsistent dates', async () => {
    const { errors, issues } = await readIssues([
      file(issue.date), file(issue.date, '2025-10-11.json'), new File(['{'], 'bad.json'), file('2025-10-13'),
    ], issue.date)
    assert.equal(errors.length, 3)
    assert.deepEqual(issues, [issue])
  })
  it('merges once, preserves edits and skips trashed entries with real encrypted storage', async () => {
    const store = new MemoryStore()
    const { vault } = await FlomoVault.create(store, 'demo')
    let writes = 0
    const session = {
      getSnapshot: () => ({ status: 'unlocked', memos: vault.all(), trashed: vault.trashed() }),
      async importJson(json: string) {
        vault.merge(parseMemosJson(json).memos)
        await vault.flush()
        writes++
      },
    } as unknown as FlomoSession
    const files = [file(issue.date), file(issue.date)]
    const first = await receiveIssues(session, files, signal)
    assert.equal(first?.added, 1)
    assert.equal(writes, 1)
    assert.equal(vault.all()[0]?.content, memo.content)
    for (const path of store.paths()) assert.ok(!store.raw(path)?.includes(issue.concept))
    vault.edit(memo.id, '我改过标题和标签了')
    await receiveIssues(session, files, signal)
    assert.equal(vault.all()[0]?.content, '我改过标题和标签了')
    vault.trash(memo.id)
    await receiveIssues(session, files, signal)
    assert.equal(writes, 1)
    assert.equal(vault.all().length, 0)
  })
  it('does not write after a lock, a disconnect, or while offline', async () => {
    const memos: Memo[] = []
    const state = { status: 'locked', memos, offline: false }
    const session = { getSnapshot: () => state, importJson() { assert.fail('unexpected import') } } as unknown as FlomoSession
    const files = [file(issue.date)]
    assert.equal(await receiveIssues(session, files, signal), undefined)
    state.status = 'unlocked'
    assert.equal(await receiveIssues(session, files, AbortSignal.abort()), undefined)
    state.offline = true
    await assert.rejects(receiveIssues(session, files, signal), /同步/)
  })
})
