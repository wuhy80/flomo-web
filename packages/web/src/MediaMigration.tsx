/**
 * One-time move of the pictures that are still in the Git repository.
 *
 * The copy is deliberately conservative: upload first, rewrite the refs, flush,
 * and only then delete the repository blobs. An interrupted run therefore leaves
 * a notebook that still renders, with the remaining pictures picked up by the
 * next run — the count in the result says how many actually moved.
 *
 * @module @flomo/web/MediaMigration
 */

import type * as React from 'react'
import { useState } from 'react'

import type { GitHubVaultSession } from '@flomo/ui'

export interface MediaMigrationProps {
  /** The live session; null before a repository is connected. */
  session: GitHubVaultSession | null
  /** Whether a bucket is configured — migration is pointless without one. */
  enabled: boolean
}

/**
 * The migration control.
 * @param props - the session and whether object storage is configured.
 * @returns the button and its progress line.
 */
export function MediaMigration({ session, enabled }: MediaMigrationProps): React.ReactElement {
  const [running, setRunning] = useState(false)
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)
  const [result, setResult] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const run = (): void => {
    if (session === null || running) return
    setRunning(true)
    setError(null)
    setResult(null)
    setProgress({ done: 0, total: 0 })
    void (async () => {
      try {
        const { migrated, failed } = await session.migrateMedia((done, total) =>
          setProgress({ done, total }),
        )
        setResult(
          failed === 0
            ? `已迁移 ${migrated} 张图片，仓库里的副本已清理。`
            : `已迁移 ${migrated} 张；${failed} 张读取失败，仍留在仓库里，可稍后重试。`,
        )
      } catch (caught) {
        setError(caught instanceof Error ? caught.message : '迁移失败，请重试。')
      } finally {
        setRunning(false)
        setProgress(null)
      }
    })()
  }

  return (
    <div style={{ marginTop: 18, borderTop: '1px solid var(--flomo-border)', paddingTop: 14 }}>
      <div className="fl-recovery-title" style={{ color: 'var(--flomo-text)' }}>
        历史图片迁移
      </div>
      <p className="fl-review-note" style={{ marginTop: 8 }}>
        把仓库里已有的图片搬到对象存储：先上传、再改写引用、最后删除仓库副本，
        中途失败不会让笔记里的图打不开。可以重复执行，已迁移的会跳过。
      </p>

      {progress !== null ? (
        <p className="fl-recovery-hint">
          {progress.total === 0
            ? '正在扫描引用…'
            : `正在迁移 ${progress.done} / ${progress.total}…`}
        </p>
      ) : null}
      {result !== null ? <p className="fl-review-note">{result}</p> : null}
      {error !== null ? (
        <div className="fl-gate-error" role="alert">
          {error}
        </div>
      ) : null}

      <div style={{ marginTop: 12 }}>
        <button
          type="button"
          className="fl-button fl-button-primary"
          disabled={!enabled || running || session === null}
          title={enabled ? undefined : '先在上面启用对象存储'}
          onClick={run}
        >
          {running ? '迁移中…' : '把历史图片迁到对象存储'}
        </button>
      </div>
    </div>
  )
}
