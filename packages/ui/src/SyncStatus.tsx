import { useEffect, useRef } from 'react'
import type { FlomoSession, SessionSnapshot } from './session.ts'

/** Keep the session and its live draft objects mounted for foreground checks. */
export function useCloudSync(session: FlomoSession, snapshot: SessionSnapshot, address: string) {
  const available = !!session.checkSync && snapshot.status === 'unlocked' && !snapshot.preview
  const last = useRef<string>()
  useEffect(() => {
    if (!available) { last.current = undefined; return }
    if (last.current && last.current !== address) flush(session)
    last.current = address
  }, [session, available, address])
  useEffect(() => {
    if (!available) return
    const resume = () => {
      if (!document.hidden && navigator.onLine) void session.checkSync?.()
    }
    const online = () => void session.checkSync?.(true)
    const leave = () => flush(session)
    const visibility = () => document.hidden ? leave() : resume()
    window.addEventListener('focus', resume)
    window.addEventListener('online', online)
    window.addEventListener('pagehide', leave)
    document.addEventListener('visibilitychange', visibility)
    const timer = window.setInterval(() => {
      const state = session.getSnapshot()
      if (state.retryAt !== undefined) {
        if (Date.now() >= state.retryAt) resume()
        return
      }
      if (state.offline || (!state.pendingSync && !state.syncIssue &&
          Date.now() - (state.lastSyncAt ?? 0) >= 300_000)) resume()
    }, 30_000)
    return () => {
      window.removeEventListener('focus', resume)
      window.removeEventListener('online', online)
      window.removeEventListener('pagehide', leave)
      document.removeEventListener('visibilitychange', visibility)
      window.clearInterval(timer)
    }
  }, [available, session])
}

function flush(session: FlomoSession) {
  session.drafts?.flushEditors()
  const state = session.getSnapshot()
  if (state.pendingSync && !state.saving && !state.syncing && !state.syncIssue) void session.save()
}

export function syncLabel(state: SessionSnapshot) {
  if (state.localIssue) return '本机保存异常'
  if (state.localSaving) return '正在存入本机…'
  if (state.saving || state.syncing) return '同步中…'
  if (state.pendingImages && (state.offline || !state.syncIssue && !state.error)) {
    return '已存本机 · ' + state.pendingImages + ' 张图片待同步'
  }
  if (state.pendingSync && state.offline) return '已存本机 · 离线'
  if (state.error || state.syncIssue && !state.offline) return '同步失败'
  if (state.pendingSync) return '已存本机 · 待同步'
  return state.offline ? '离线' : ''
}

export function SyncStatus({ session, state }: { session: FlomoSession; state: SessionSnapshot }) {
  const busy = !!(state.saving || state.syncing)
  const warning = !!(state.localIssue || state.syncIssue || state.error)
  const name = syncLabel(state) || '已同步'
  const time = state.lastSyncAt ? new Date(state.lastSyncAt).toLocaleTimeString('zh-CN') : ''
  const title = name + (time ? ' · 上次同步 ' + time : '') + (busy ? '' : ' · 立即同步')
  return <button type="button" className="fl-cloud-sync" aria-label={name + (busy ? '' : '，立即同步')}
    title={title} disabled={busy} aria-busy={busy} data-state={warning ? 'warn' : state.pendingSync ? 'pending' : 'ok'}
    onClick={() => {
      session.drafts?.flushEditors()
      if (state.authFailed) void session.retrySync?.()
      else void session.checkSync?.(true)
    }}>
    <svg width="19" height="19" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.7"
      strokeLinecap="round" strokeLinejoin="round" fill="none" aria-hidden="true">
      <path d="M6 18.5a5 5 0 0 1-1-9.8 7 7 0 0 1 13.5 1.1 4.4 4.4 0 0 1-.4 8.7"/>
      {busy ? <path d="M9 15h.1m3 0h.1m3 0h.1" /> : warning ? <path d="M12 12v4m0 3h.01"/> :
        state.pendingSync ? <path d="M12 20v-8m-3 3 3-3 3 3"/> : <path d="m8.5 15.5 2.5 2.4 4.5-5"/>}
    </svg>
  </button>
}
