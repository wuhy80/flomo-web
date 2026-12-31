export type ReleaseChange = [kind: '新增' | '优化' | '修复', text: string]
export interface DailyRelease {
  day: string
  changes: ReleaseChange[]
}

export function releaseVersion(day: string) {
  return 'v' + day.replaceAll('-', '.')
}

export function ReleaseNotes({ releases, query }: { releases: readonly DailyRelease[]; query: string }) {
  const needle = query.trim().toLowerCase()
  const matches = releases.filter(({ day, changes }) =>
    day.includes(needle) || releaseVersion(day).includes(needle) ||
    changes.some(([kind, text]) => kind.includes(needle) || text.toLowerCase().includes(needle)))
  return <section className="fl-releases" aria-label="版本更新记录">
    <div className="fl-release-info" role="status">
      {needle ? '找到 ' + matches.length + ' 个版本' : '按北京时间归档，同一天的更新合并为一个版本。'}
    </div>
    {!matches.length && <div className="fl-empty">{needle ? '没有匹配的版本或更新内容' : '暂无版本更新'}</div>}
    {matches.map(({ day, changes }) => {
      const latest = day === releases[0]?.day
      return <details key={day + needle} open={latest || !!needle} data-latest={latest}>
        <summary>
          <time dateTime={day}>{releaseVersion(day)}</time>
          {latest && <span className="fl-release-current">当前版本</span>}
          <span className="fl-release-count">{changes.length} 项更新</span>
          <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
            <path d="m4 6 4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          </svg>
          <span className="fl-release-preview">{changes[0]?.[1]}</span>
        </summary>
        <ul>
          {changes.map(([kind, text]) => <li key={text}>
            <span className="fl-release-kind" data-kind={kind}>{kind}</span>
            <span>{text}</span>
          </li>)}
        </ul>
      </details>
    })}
  </section>
}
