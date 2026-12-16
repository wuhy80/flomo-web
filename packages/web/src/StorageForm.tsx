/**
 * The optional "store images in a bucket" settings block.
 *
 * Sits inside the app's own settings card because it is a property of this
 * device's connection, exactly like the repository and token above it: the
 * credentials live in this browser's storage and nothing about them is shared
 * with other devices.
 *
 * @module @flomo/web/StorageForm
 */

import type * as React from 'react'
import { useState } from 'react'

import type { StorageConfig } from './config.ts'

export interface StorageFormProps {
  /** What is configured now, if anything. */
  initial?: StorageConfig | undefined
  /** Persist a new configuration, or null to fall back to the repository. */
  onSave: (storage: StorageConfig | null) => void
}

/** Whether a string looks like an endpoint worth signing against. */
function endpointOk(value: string): boolean {
  try {
    const url = new URL(value)
    return url.protocol === 'https:'
  } catch {
    return false
  }
}

/**
 * The bucket form.
 * @param props - the current configuration and the save handler.
 * @returns the form element.
 */
export function StorageForm({ initial, onSave }: StorageFormProps): React.ReactElement {
  const [open, setOpen] = useState(false)
  const [endpoint, setEndpoint] = useState(initial?.endpoint ?? '')
  const [bucket, setBucket] = useState(initial?.bucket ?? '')
  const [accessKeyId, setAccessKeyId] = useState(initial?.accessKeyId ?? '')
  const [secretAccessKey, setSecretAccessKey] = useState(initial?.secretAccessKey ?? '')
  const [region, setRegion] = useState(initial?.region ?? '')
  const [prefix, setPrefix] = useState(initial?.prefix ?? '')
  const [error, setError] = useState<string | null>(null)

  const configured = initial !== undefined

  const save = (): void => {
    if (!endpointOk(endpoint.trim())) {
      setError('端点必须是 https:// 开头的地址，例如 https://<account>.r2.cloudflarestorage.com。')
      return
    }
    if (bucket.trim() === '' || accessKeyId.trim() === '' || secretAccessKey.trim() === '') {
      setError('桶名、Access Key ID、Secret 都要填写。')
      return
    }
    setError(null)
    onSave({
      endpoint: endpoint.trim(),
      bucket: bucket.trim(),
      accessKeyId: accessKeyId.trim(),
      secretAccessKey: secretAccessKey.trim(),
      ...(region.trim() === '' ? {} : { region: region.trim() }),
      ...(prefix.trim() === '' ? {} : { prefix: prefix.trim().replace(/\/?$/, '/') }),
    })
    setOpen(false)
  }

  return (
    <div style={{ marginTop: 18, borderTop: '1px solid var(--flomo-border)', paddingTop: 14 }}>
      <div className="fl-recovery-title" style={{ color: 'var(--flomo-text)' }}>
        图片存储
      </div>
      <p className="fl-review-note" style={{ marginTop: 8 }}>
        {configured
          ? `已启用：新图片上传到 ${initial?.bucket}，仓库里只留引用。`
          : '未启用：图片加密后存在仓库里（会随时间让仓库变大）。'}
      </p>
      <p className="fl-recovery-hint">
        没有国际银行卡的话，可以用 <strong>Backblaze B2</strong>（免费 10 GB，注册不绑卡）：
        建桶后在 Application Keys 里生成 keyID/applicationKey，端点填
        <code>https://s3.&lt;区域&gt;.backblazeb2.com</code>，区域填 <code>us-west-004</code> 这类，
        <strong>不要填 auto</strong>。完整步骤见仓库里的 <code>docs/R2-SETUP.md</code>。
      </p>
      <p className="fl-recovery-hint">
        用 Cloudflare R2 时：
        <a
          className="fl-md-a"
          href="https://dash.cloudflare.com/?to=/:account/r2/overview"
          target="_blank"
          rel="noreferrer"
        >
          打开 R2 控制台 ↗
        </a>
        （建桶后 CORS 放行 <code>https://wuhy80.github.io</code> 的 GET/PUT）；
        令牌在
        <a
          className="fl-md-a"
          href="https://dash.cloudflare.com/?to=/:account/r2/api-tokens"
          target="_blank"
          rel="noreferrer"
        >
          API Tokens ↗
        </a>
        里建，权限选 Object Read &amp; Write 并限定到这一个桶。
      </p>

      {open ? (
        <>
          <label className="fl-field">
            <span className="fl-field-label">端点（R2 的 S3 地址）</span>
            <input
              className="fl-input"
              value={endpoint}
              spellCheck={false}
              placeholder="https://<account>.r2.cloudflarestorage.com"
              onChange={(event) => setEndpoint(event.target.value)}
            />
          </label>
          <label className="fl-field">
            <span className="fl-field-label">桶名</span>
            <input
              className="fl-input"
              value={bucket}
              spellCheck={false}
              onChange={(event) => setBucket(event.target.value)}
            />
          </label>
          <label className="fl-field">
            <span className="fl-field-label">Access Key ID</span>
            <input
              className="fl-input"
              value={accessKeyId}
              spellCheck={false}
              onChange={(event) => setAccessKeyId(event.target.value)}
            />
          </label>
          <label className="fl-field">
            <span className="fl-field-label">Secret Access Key</span>
            <input
              className="fl-input"
              type="password"
              value={secretAccessKey}
              spellCheck={false}
              onChange={(event) => setSecretAccessKey(event.target.value)}
            />
          </label>
          <label className="fl-field">
            <span className="fl-field-label">区域（R2 填 auto；Backblaze B2 填 us-west-004 这类）</span>
            <input
              className="fl-input"
              value={region}
              spellCheck={false}
              placeholder="auto"
              onChange={(event) => setRegion(event.target.value)}
            />
          </label>
          <label className="fl-field">
            <span className="fl-field-label">键前缀（可留空，便于一个桶放多个笔记本）</span>
            <input
              className="fl-input"
              value={prefix}
              spellCheck={false}
              placeholder="flomo/"
              onChange={(event) => setPrefix(event.target.value)}
            />
          </label>
          {error !== null ? (
            <div className="fl-gate-error" role="alert">
              {error}
            </div>
          ) : null}
          <p className="fl-recovery-hint">
            令牌只需这个桶的「对象读取与写入」权限。保存后本设备的图片会直接传到桶里，
            已有图片仍按原引用从仓库读取。
          </p>
        </>
      ) : null}

      <div style={{ display: 'flex', gap: 8, marginTop: 12, flexWrap: 'wrap' }}>
        {open ? (
          <>
            <button type="button" className="fl-button fl-button-primary" onClick={save}>
              保存
            </button>
            <button type="button" className="fl-button" onClick={() => setOpen(false)}>
              取消
            </button>
          </>
        ) : (
          <button type="button" className="fl-button" onClick={() => setOpen(true)}>
            {configured ? '修改图片存储' : '启用对象存储'}
          </button>
        )}
        {configured && !open ? (
          <button
            type="button"
            className="fl-button"
            onClick={() => {
              // Deliberately keep the typed values in the form: disabling only
              // removes the config from storage, and wiping the fields would
              // make "turn it back on" mean re-pasting a secret that is already
              // in front of the user.
              onSave(null)
              setOpen(true)
            }}
          >
            改回存在仓库里
          </button>
        ) : null}
      </div>
    </div>
  )
}
