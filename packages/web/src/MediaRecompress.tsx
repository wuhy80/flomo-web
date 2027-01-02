/**
 * Settings blocks for images that were stored before uploads switched to WebP:
 * one to re-encode them in place, one to measure what is there now and what
 * lowering quality or the edge limit could still save.
 *
 * Measurements are read-only: the estimates are trial encodes in a canvas that
 * are never uploaded. The rewrite pass only replaces images that come out
 * meaningfully smaller, and repository files keep their old blob in Git history.
 *
 * @module @flomo/web/MediaRecompress
 */

import type * as React from 'react'
import { useState } from 'react'

import type { GitHubVaultSession, ImageStats } from '@flomo/ui'

export interface MediaRecompressProps {
  cos?: boolean
  /** The live session; null before a repository is connected. */
  session: GitHubVaultSession | null
}

/**
 * Format a byte count for the result line.
 * @param bytes - the count.
 * @returns e.g. `1.2 MB`.
 */
function formatBytes(bytes: number): string {
  if (!bytes) return '0 KB'
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`
  return `${Math.max(1, Math.round(bytes / 1024))} KB`
}

function yearlyCost(bytes: number, price: number) {
  const amount = bytes / 1024 ** 3 * price * 12
  return amount > 0 && amount < 0.01 ? '不足 0.01' : '约 ' + amount.toFixed(2)
}

/** Friendly names for the formats the vault actually stores. */
function formatName(mime: string): string {
  if (mime === 'image/webp') return 'WebP'
  if (mime === 'image/jpeg') return 'JPEG'
  if (mime === 'image/png') return 'PNG'
  if (mime === 'image/gif') return 'GIF'
  if (mime === 'image/svg+xml') return 'SVG'
  return mime.replace('image/', '').toUpperCase()
}

/**
 * The recompress + stats controls.
 * @param props - the session.
 * @returns the buttons, progress lines and results.
 */
export function MediaRecompress({ session, cos }: MediaRecompressProps): React.ReactElement {
  const [price, setPrice] = useState('0.099')
  const [running, setRunning] = useState(false)
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)
  const [result, setResult] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const [statsRunning, setStatsRunning] = useState(false)
  const [statsProgress, setStatsProgress] = useState<{ done: number; total: number } | null>(null)
  const [stats, setStats] = useState<ImageStats | null>(null)
  const [statsError, setStatsError] = useState<string | null>(null)

  const run = (): void => {
    if (session === null || running) return
    setRunning(true)
    setError(null)
    setResult(null)
    setProgress({ done: 0, total: 0 })
    void (async () => {
      try {
        const outcome = await session.recompressMedia?.((done, total) =>
          setProgress({ done, total }),
        )
        if (outcome === undefined) {
          setError('当前会话不支持重新压缩。')
          return
        }
        const { compressed, skipped, failed, savedBytes } = outcome
        if (compressed) setStats(null)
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

  const measure = (): void => {
    if (session === null || statsRunning) return
    setStatsRunning(true)
    setStatsError(null)
    setStats(null)
    setStatsProgress({ done: 0, total: 0 })
    void (async () => {
      try {
        const outcome = await session.mediaStats?.((done, total) =>
          setStatsProgress({ done, total }),
        )
        if (outcome === undefined) {
          setStatsError('当前会话不支持统计。')
          return
        }
        setStats(outcome)
      } catch (caught) {
        setStatsError(caught instanceof Error ? caught.message : '统计失败，请重试。')
      } finally {
        setStatsRunning(false)
        setStatsProgress(null)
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

      <div style={{ marginTop: 12, display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button
          type="button"
          className="fl-button fl-button-primary"
          disabled={statsRunning || running || session === null}
          onClick={run}
        >
          {running ? '压缩中…' : '重新压缩旧图片'}
        </button>
        <button
          type="button"
          className="fl-button"
          disabled={statsRunning || running || session === null}
          onClick={measure}
        >
          {statsRunning ? '统计中…' : '统计当前图片'}
        </button>
      </div>

      {statsProgress !== null ? (
        <p className="fl-recovery-hint">
          {statsProgress.total === 0
            ? '正在读取图片列表…'
            : `正在测量并试算 ${statsProgress.done} / ${statsProgress.total}…`}
        </p>
      ) : null}
      {statsError !== null ? (
        <div className="fl-gate-error" role="alert">
          {statsError}
        </div>
      ) : null}
      {stats !== null ? (
        <div className="fl-review-note" style={{ marginTop: 10 }}>
          <p>
            共 <strong>{stats.images}</strong> 张图片
            {stats.failed > 0 ? `（其中 ${stats.failed} 张读取失败，未计入）` : ''}：
          </p>
          <p>
            解密后（图片本身）合计 <strong>{formatBytes(stats.originalBytes)}</strong>；
            存储占用（加密后的 JSON，含 base64）合计{' '}
            <strong>{formatBytes(stats.storedBytes)}</strong>。
          </p>
          <div className="fl-cos-fee">
            <p>仓库 {formatBytes(stats.storedBytes - stats.externalBytes)} · {cos ? '腾讯云 COS' : '对象存储'} {formatBytes(stats.externalBytes)}</p>
            <label>腾讯云 COS 标准存储参考单价 <input type="number" className="fl-input" step="0.001" min="0"
              value={price} onChange={e => setPrice(e.target.value)} />元 / GB / 月</label>
            {price && Number(price) >= 0 && Number.isFinite(Number(price)) && <p>
              {cos && <span>当前 COS 图片 <strong>{yearlyCost(stats.externalBytes, Number(price))}</strong> 元 / 年。 </span>}
              全部迁入 <strong>{yearlyCost(stats.storedBytes, Number(price))}</strong> 元 / 年。
            </p>}
            <small>按已读取的加密附件估算，未计入无引用文件、历史版本、请求和流量费。实际价格以所在地域账单为准。</small>
          </div>
          {stats.byMime.length > 0 ? (
            <p>
              按格式：
              {stats.byMime
                .map((bucket) => `${formatName(bucket.mime)} ${bucket.count} 张 · ${formatBytes(bucket.bytes)}`)
                .join(' ｜ ')}
            </p>
          ) : null}
          {stats.estimates.length > 0 ? (
            <>
              <p style={{ marginTop: 6 }}>如果进一步降低（只是试算，不会改动任何东西）：</p>
              <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
                {stats.estimates.map((estimate) => (
                  <li key={estimate.label}>
                    {estimate.label} → 约 {formatBytes(estimate.bytes)}，再省约{' '}
                    <strong>{formatBytes(estimate.savedBytes)}</strong>（解密后口径）
                  </li>
                ))}
              </ul>
              <p className="fl-recovery-hint" style={{ marginTop: 6 }}>
                试算把每张图实际编码一遍后取较小者；真正替换时仍按「至少省 16KB 且 15%」的
                门槛，所以实际节省可能略低于估算。实际存储还要再乘约 1.34（加密 + base64）。
              </p>
            </>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
