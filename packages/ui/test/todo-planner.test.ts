import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { QUADRANTS, parseDateOnly, todoQuadrant, type Todo } from '@flomo/core'
import { bySchedule, emptyFilter, futureDay, matchesTask, parseTask, quadrantPatch, todayGroup, weeklySummary } from '../src/todo-planner.ts'

const today = '2026-12-26'
const task: Todo = { id: 'a', content: '任务', createdAt: '' }

describe('quick capture', () => {
  it('recognizes Chinese schedules without turning plans into deadlines', () => {
    assert.deepEqual(parseTask('明天下午3点 和客户开会 P1', today),
      { content: '和客户开会', plan: '2026-12-27', time: '15:00', priority: 'P1' })
    assert.deepEqual(parseTask('下周五 提交项目报告 P2', today),
      { content: '提交项目报告', plan: '2027-01-01', priority: 'P2' })
    assert.deepEqual(parseTask('每周一上午9点 部门例会', today), { content: '部门例会',
      plan: '2026-12-28', time: '09:00', repeat: { unit: 'week', every: 1 } })
    assert.deepEqual(parseTask('每月最后一天 整理账单', today), { content: '整理账单',
      plan: '2026-12-31', repeat: { unit: 'monthEnd', every: 1 } })
    assert.deepEqual(parseTask('今天 截止下周一 发周报', today), { content: '发周报', plan: today, due: '2026-12-28' })
    assert.deepEqual(parseTask('每隔3天 早上8点半 浇花', today), { content: '浇花', time: '08:30',
      plan: today, repeat: { unit: 'day', every: 3 } })
    assert.deepEqual(parseTask('2027-02-29 P10', today), { content: '2027-02-29 P10' })
    assert.deepEqual(parseTask('明天', today), { content: '明天' })
  })
})

describe('planner projections', () => {
  it('keeps open plans and deadlines visible and sorts dated tasks before unplanned tasks', () => {
    assert.equal(todayGroup({ ...task, due: '2026-12-25', plan: today }, today), '逾期')
    assert.equal(todayGroup({ ...task, plan: '2026-12-23' }, today), '此前计划')
    assert.equal(futureDay({ ...task, plan: today, due: '2027-01-02' }, today, '2027-01-02'), '2027-01-02')
    assert.deepEqual([task, { ...task, plan: '2027-01-01' }, { ...task, due: today }].sort(bySchedule)
      .map(t => t.plan ?? t.due), [today, '2027-01-01', undefined])
  })

  it('lands in the requested quadrant and never changes an unrelated deadline', () => {
    for (const { key } of QUADRANTS) {
      for (const due of [undefined, '2026-12-25', '2027-02-28']) {
        const t = { ...task, plan: today, due }
        const patch = quadrantPatch(t, key, today)
        assert.equal(todoQuadrant({ ...t, ...patch } as Todo, parseDateOnly(today)), key)
        if (due !== '2026-12-25') assert.equal(patch.due, undefined)
      }
    }
  })
  it('combines query, project, priority and tag, and uses local week boundaries for reports', () => {
    const t = { ...task, project: '发布', tags: ['开发'], notes: '准备数据', priority: 'P2' as const }
    const filter = { ...emptyFilter, query: '发布 数据', priority: 'P2', tag: '开发' }
    assert.ok(matchesTask(t, filter, today))
    assert.ok(!matchesTask(t, { ...filter, priority: 'P1' }, today))
    const report = weeklySummary([{ ...t, completedAt: new Date(2026, 11, 21, 0).toISOString() },
      { ...task, content: '上周', completedAt: new Date(2026, 11, 20, 23).toISOString() }], today)
    assert.match(report, /〔发布〕任务/)
    assert.doesNotMatch(report, /上周/)
  })
})
