import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { archive } from '../scripts/release-archive.ts'
import { dailyReleases } from '../scripts/releases.ts'

const record = (iso: string, subject: string) => Date.parse(iso) / 1000 + '\t' + subject

describe('daily web releases', () => {
  it('uses Beijing midnight, groups the same day across builds and skips days without a change', () => {
    const log = [
      record('2026-12-31T15:59:59Z', 'fix(editor): 保留光标位置'),
      record('2026-12-31T16:00:00Z', 'feat(web): 支持搜索'),
      record('2027-01-01T13:30:00Z', 'perf: 缩短加载时间'),
      record('2027-01-01T14:30:00Z', 'feat(web): 支持搜索'),
      record('2027-01-02T08:00:00Z', 'test: 覆盖版本号'),
      record('2027-01-03T00:00:00Z', '修正按钮说明'),
    ].join('\n')
    const days = dailyReleases(log, [])
    assert.deepEqual(days, [
      { day: '2027-01-03', changes: [['优化', '修正按钮说明']] },
      { day: '2027-01-01', changes: [['新增', '支持搜索'], ['优化', '缩短加载时间']] },
      { day: '2026-12-31', changes: [['修复', '保留光标位置']] },
    ])
    assert.deepEqual(dailyReleases(log, days), days)
  })

  it('merges additional updates into an existing day without changing the archive', () => {
    const extra = record('2026-12-30T15:00:00Z', 'feat(ui)!: 查看版本记录')
    const days = dailyReleases(extra)
    assert.equal(days.length, archive.length)
    assert.deepEqual(days.find(item => item.day === '2026-12-30')?.changes.at(-1), ['新增', '查看版本记录'])
    assert.deepEqual(dailyReleases(''), archive)
    assert.equal(new Set(archive.map(item => item.day)).size, archive.length)
    assert.ok(archive.every(item => item.changes.length > 0))
  })

  it('omits maintenance, malformed records and empty summaries', () => {
    const log = ['docs: help', 'chore(deps): update', 'ci: config', 'build: vite', 'refactor: clean',
      'feat: ', 'fixup! bug', 'Merge branch main'].map(s => record('2027-01-01T09:00:00Z', s)).join('\n')
    assert.deepEqual(dailyReleases(log + '\nmalformed', []), [])
  })
})
