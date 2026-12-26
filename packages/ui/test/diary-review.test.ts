import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { nodeRef } from '@flomo/core'
import { appendToDay, carryTasks, diaryDays, pendingTasks, reportPeriod, reportText, reviewMarkdown, reviewRows, shiftDay } from '../src/diary-review.ts'
import { templateBook, templateIndex } from '../src/outline-settings.ts'
import { EditorDrafts } from '../src/editor-drafts.ts'

describe('diary navigation and review', () => {
  const prev = { day: '2026-12-24', text: '#日记/2026/12/24\n- 工作记录\n  - [ ] 起草方案\n  - [x] 评审\n- [ ] 买菜\n```\n- [ ] 假任务\n```' }
  const now = { day: '2026-12-25', text: '- [x] 买菜\n#日记/2026/12/25' }
  it('uses calendar days, leap dates and the configured weekday schedule', () => {
    assert.equal(shiftDay('2024-03-01', -1), '2024-02-29')
    assert.equal(shiftDay('2026-12-31', 1), '2027-01-01')
    assert.deepEqual(reportPeriod('2026-01-02', '周报'), ['2025-12-27', '2026-01-02'])
    assert.deepEqual(reportPeriod('2024-02-12', '月报'), ['2024-02-01', '2024-02-29'])
    assert.deepEqual(reportPeriod(now.day, '年度总结'), ['2026-01-01', '2026-12-31'])
    const book = templateBook()
    book.primary = 3
    book.schedule[6] = 1
    assert.equal(templateIndex(book, now.day), 3)
    assert.equal(templateIndex(book, '2026-12-26'), 1)
  })
  it('carries unchecked items once with a source reference, preserving the trailing date', () => {
    const tasks = pendingTasks(prev, now)
    assert.deepEqual(tasks.map((hit) => hit.title), ['起草方案'])
    const text = carryTasks(now, tasks)!
    assert.equal(text, '- [x] 买菜\n- 工作记录\n  - [ ] 起草方案 ' + nodeRef(tasks[0]!) + '\n#日记/2026/12/25')
    assert.equal(pendingTasks(prev, { ...now, text }).length, 0)
    assert.equal(appendToDay({ ...now, text: '```js\n' }, '内容'), null)
    assert.equal(appendToDay({ ...now, text: '' }, '内容'), '内容')
  })
  it('preserves same-named tasks under different projects and never duplicates an existing heading', () => {
    const source = { ...prev, text: '- 项目甲\n  - [ ] 跟进\n- 项目乙\n  - [ ] 跟进\n  - [ ] 对齐' }
    const today = { ...now, text: '## 项目甲\n- 旧记录\n## 项目乙\n- [x] 对齐\n## 复盘' }
    const tasks = pendingTasks(source, today)
    assert.deepEqual(tasks.map((t) => t.project), ['项目甲', '项目乙'])
    const text = carryTasks(today, tasks)!
    assert.equal(text, '## 项目甲\n- 旧记录\n- [ ] 跟进 ' + nodeRef(tasks[0]!) +
      '\n## 项目乙\n- [x] 对齐\n- [ ] 跟进 ' + nodeRef(tasks[1]!) + '\n## 复盘')
    assert.deepEqual(pendingTasks(source, { ...today, text }), [])
    assert.equal(carryTasks({ ...today, text: '```\n' }, tasks), null)
  })
  it('keeps parent/child tasks together and carries selected children without an unchecked parent', () => {
    const source = { ...prev, text: '- [ ] 发布\n  - [ ] 验证\n  - [x] 测试' }
    const tasks = pendingTasks(source, now)
    const all = carryTasks(now, tasks)!
    assert.ok(all.includes('- [ ] 发布 ' + nodeRef(tasks[0]!) + '\n  - [ ] 验证 '))
    const partial = carryTasks(now, tasks.slice(1))!
    assert.ok(partial.includes('- 发布\n  - [ ] 验证 '))
    assert.ok(!partial.includes('测试'))
  })
  it('exports all matching pages with task status, project and date, excluding unrelated content', () => {
    const hits = Array.from({ length: 18 }, (_, i) => reviewRows({
      day: shiftDay(now.day, -i), text: '- 工作\n  - [x] 跟进\n- 私人笔记',
    }, 'task', '工作')[0]!)
    const text = reviewMarkdown(hits)
    assert.equal(text.split('## ').length, 19)
    assert.ok(text.includes('2026-12-08\n\n- [x] 工作 › 跟进'))
    assert.ok(!text.includes('私人笔记'))
  })
  it('includes nested topics and task projects but skips fenced examples', () => {
    assert.equal(reviewRows(prev, 'topic', '工作')[0]!.body, '- 工作记录\n  - [ ] 起草方案\n  - [x] 评审')
    assert.deepEqual(reviewRows(prev, 'task', '工作记录').map((t) => t.task), [false, true])
    assert.equal(reviewRows(prev, 'task', '').length, 3)
  })
  it('indexes the actual diary date, preferring drafts that have no version conflict', async () => {
    const drafts = new EditorDrafts(undefined, 'test')
    await drafts.put('diary:2026-12-23', { value: '- 草稿', base: '' })
    await drafts.put('diary:' + prev.day, { value: '- 冲突', base: '不同版本' })
    const memo = { id: '1', createdAt: '2026-12-27', updatedAt: '2026-12-28', content: prev.text, tags: ['日记/2026/12/24'] }
    const entries = diaryDays([{ ...memo, id: '2', content: '重复', createdAt: '2026-12-29' }, memo], now, drafts)
    assert.equal(entries.length, 3)
    assert.equal(reportText(entries, '2026-12-23', now.day), '2026-12-23\n- 草稿\n\n2026-12-24\n' +
      prev.text.split('\n').slice(1).join('\n') + '\n\n2026-12-25\n- [x] 买菜')
  })
})
