/**
 * One-time re-encode of images that were stored before uploads switched to
 * WebP.
 *
 * Only images that come out meaningfully smaller are rewritten; the ref stays
 * the same, so no memo text changes. Repository files keep their old blob in
 * Git history (only new commits get smaller), while bucket objects are replaced
 * outright — the hint says so instead of promising a smaller repository.
 *
 * @module @flomo/web/MediaRecompress
 */

import type * as React from 'react'
import { useState } from 'react'

import type { GitHubVaultSession } from '@flomo/ui'

export interface MediaRecompressProps {
  /** The live session; null before a repository is connected. */
  session: GitHubVaultSession | null
}

/**
 * Format a byte count for the result line.
 * @param bytes - the count.
 * @returns e.g. `1.2 MB`.
 */
function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`
  return `${Math.round(bytes / 1024)} KB`
}

/**
 * The recompress control.
 * @param props - the session.
 * @returns the button and its progress line.
 */
export function MediaRecompress({ session }: MediaRecompressProps): React.ReactElement {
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
        const { compressed, skipped, failed, savedBytes } = await session.recompressMedia?.(
          (done, total) => setProgress({ done, total }),
        ) ?? { compressed: 0, skipped: 0, failed: 0, savedBytes: 0 }
        setResult(
          `重新压缩 ${compressed} 张，省下 ${formatBytes(savedBytes)}；` +
            `${skipped} 张已经够小，${failed} 张读取失败。`,
        )
      } catch (caught) {
        setError(caught instanceof Error ? caught.message : '压缩失败，请重试。')
      } finally {
        setRunning(false)
        setProgress(null)
      }
    })()
  }

  return (
    <div style={{ marginTop: 18, borderTop: '1px solid var(--flomo-border)', paddingTop: 14 }}>
      <div className="fl-recovery-title" style={{ color: 'var(--flomo-text)' }}>
        重新压缩旧图片
      </div>
      <p className="fl-review-note" style={{ marginTop: 8 }}>
        之前存的图片是原格式，现在上传都会转成 WebP。点这里把旧的也压一遍：只重写明显变小的，
        还在原路径、引用不变，笔记文字不会动。桶里的对象会被直接替换；仓库里的旧文件仍留在
        Git 历史里，变小的只是当前版本。
      </p>

      {progress !== null ? (
        <p className="fl-recovery-hint">
          {progress.total === 0
            ? '正在扫描图片…'
            : `正在处理 ${progress.done} / ${progress.total}…`}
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
          disabled={running || session === null}
          onClick={run}
        >
          {running ? '压缩中…' : '重新压缩旧图片'}
        </button>
      </div>
    </div>
  )
}
