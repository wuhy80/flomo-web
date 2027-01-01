import type * as React from 'react'
import { useEffect, useState } from 'react'
import { disableTrust, loadTrust, TRUST_UNTIL_LOCK } from './device-trust.ts'

function trustExpiry(): number | undefined {
  return loadTrust()?.expires
}

/** Show the local grant without keeping a copy of the key in component state. */
export function DeviceTrustSettings({ lock, locking }: {
  lock: () => void
  locking: boolean
}): React.ReactElement {
  const [expires, setExpires] = useState(trustExpiry)
  const [error, setError] = useState(false)
  useEffect(() => {
    const refresh = () => setExpires(trustExpiry())
    window.addEventListener('storage', refresh)
    window.addEventListener('focus', refresh)
    const timer = window.setInterval(refresh, 60_000)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('storage', refresh)
      window.removeEventListener('focus', refresh)
    }
  }, [])

  return (
    <section className="fl-card-lg" style={{ marginTop: 16 }}>
      <h3 className="fl-settings-title">本机解锁</h3>
      <p className="fl-review-note" role="status" style={{ marginBottom: 12 }}>
        {expires === undefined ? '下次打开时需要重新解锁。'
          : expires === TRUST_UNTIL_LOCK ? '已开启持续免密，直到锁定或断开连接。'
          : `免密至 ${new Date(expires).toLocaleString('zh-CN', { hour12: false })}。`}
        {expires !== undefined && '免密期间，使用此浏览器的人也能查看笔记。'}
      </p>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button type="button" className="fl-button" onClick={lock} disabled={locking}>
          {locking ? '锁定中…' : '锁定笔记'}
        </button>
        {expires !== undefined && <button type="button" className="fl-button" disabled={locking}
          onClick={() => {
            disableTrust()
            const remaining = trustExpiry()
            setExpires(remaining)
            setError(remaining !== undefined)
          }}>取消免密</button>}
      </div>
      {error && expires !== undefined && <p role="alert" className="fl-gate-error">未能取消免密，请检查浏览器存储权限。</p>}
      <p className="fl-recovery-hint">
        Ctrl / ⌘ + Shift + L 可锁定当前页面并取消免密。重新解锁时可更改免密期限。
      </p>
    </section>
  )
}
