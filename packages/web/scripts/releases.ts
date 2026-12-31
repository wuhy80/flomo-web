import { execFileSync } from 'node:child_process'
import type { DailyRelease, ReleaseChange } from '../../ui/src/ReleaseNotes.tsx'
import { archive, collectFrom } from './release-archive.ts'

const dateInChina = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
})

function changeFor(subject: string): ReleaseChange | undefined {
  const match = /^([a-z]+)(?:\([^)]*\))?!?[:：]\s*(.*)$/i.exec(subject)
  const kind = match?.[1]?.toLowerCase()
  if (kind && ['chore', 'docs', 'ci', 'build', 'test', 'refactor'].includes(kind)) return
  if (/^(fixup!|squash!|Merge |WIP\b)/i.test(subject)) return
  const text = (match?.[2] ?? subject).trim()
  if (!text) return
  const label = kind === 'feat' ? '新增' : kind === 'fix' || kind === 'revert' ? '修复' : '优化'
  return [label, text]
}

/** git log records contain only the commit time and subject. Nothing from a
 * connected notebook or from the build machine's clock enters the page. */
export function dailyReleases(log: string, history: readonly DailyRelease[] = archive): DailyRelease[] {
  const days = new Map(history.map(({ day, changes }) => [day, [...changes]]))
  for (const line of log.split(/\r?\n/)) {
    const record = /^(\d+)\t(.+)$/.exec(line)
    if (!record) continue
    const time = new Date(Number(record[1]) * 1000)
    if (!Number.isFinite(time.getTime())) continue
    const change = changeFor(record[2]!.trim())
    if (!change) continue
    const day = dateInChina.format(time)
    const changes = days.get(day) ?? []
    if (!changes.some(([, text]) => text === change[1])) changes.push(change)
    days.set(day, changes)
  }
  return [...days].filter(([, changes]) => changes.length)
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([day, changes]) => ({ day, changes }))
}

export function webReleases(root: string) {
  let log = ''
  try {
    log = execFileSync('git', [
      'log', '--no-merges', '--format=%ct%x09%s', '--since=' + collectFrom, '--',
      'packages/ui/src', 'packages/core/src', 'packages/web/src', 'packages/web/public',
      'packages/web/index.html', 'packages/web/vite.config.ts',
      ':(exclude,glob)**/*.test.*', ':(exclude,glob)**/*.md',
    ], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
  } catch (error) {
    // Source ZIPs can still build. Surface Git errors during deployment.
    if (process.env.GITHUB_ACTIONS === 'true') throw error
    console.warn('无法读取完整 Git 历史，版本更新仅显示已整理的记录。')
  }
  return dailyReleases(log)
}
