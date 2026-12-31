/**
 * The web app root: connection settings, then the shared flomo shell.
 *
 * @module @flomo/web/App
 */

import type * as React from 'react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { createR2MediaStore } from '@flomo/core'
import { FlomoApp, GitHubVaultSession, browserCacheArea, tokenDaysLeft, type FlomoAppProps } from '@flomo/ui'

import { clearConfig, configFromLogin, loadConfig, saveConfig } from './config.ts'
import type { StorageConfig, WebConfig } from './config.ts'
import { TOKEN_CREATE_URL } from './connection-rules.ts'
import {
  beginLogin,
  clearCallbackFromUrl,
  oauthConfigured,
  refreshSession,
  takeCallback,
} from './oauth.ts'
import { SetupForm } from './SetupForm.tsx'
import { StorageForm } from './StorageForm.tsx'
import { MediaMigration } from './MediaMigration.tsx'
import { MediaRecompress } from './MediaRecompress.tsx'

/**
 * Renew an OAuth token this far before it lapses, so a save does not race the
 * expiry. Five minutes is long enough to cover a slow write and short enough
 * that the token in hand is still the useful one.
 */
const REFRESH_MARGIN_MS = 5 * 60 * 1000

declare const __FLOMO_RELEASES__: FlomoAppProps['releases']

/**
 * Whether a stored token is worth renewing before use.
 * @param config - the stored config.
 * @returns true when it is an OAuth token with a refresh token and little time left.
 */
function needsRefresh(config: WebConfig): boolean {
  return (
    config.auth === 'oauth' &&
    typeof config.refreshToken === 'string' &&
    typeof config.expiresAt === 'number' &&
    config.expiresAt - Date.now() < REFRESH_MARGIN_MS
  )
}

/**
 * The current query string, or `''` where there is no document.
 *
 * Guarded twice on purpose: server rendering has no `window` at all, and a test
 * harness may install one that has storage but no `location`.
 * @returns `location.search`, or an empty string.
 */
function currentSearch(): string {
  try {
    return typeof window === 'undefined' ? '' : (window.location?.search ?? '')
  } catch {
    return ''
  }
}

/**
 * The application.
 * @returns the app element.
 */
export function App(): React.ReactElement {
  // Started synchronously from the initial state so the first paint never shows
  // a setup form to someone who is in fact mid-callback: a `?code=` in the URL
  // means the answer is already on its way.
  const [callback, setCallback] = useState<'idle' | 'pending'>(() => {
    const search = currentSearch()
    return search.includes('code=') || search.includes('error=') ? 'pending' : 'idle'
  })

  const [config, setConfig] = useState<WebConfig | null>(() => loadConfig())
  const [editing, setEditing] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [renewing, setRenewing] = useState(false)

  /**
   * The token a refresh was already attempted for.
   *
   * Without this, a relay that answers with a short lifetime (or no lifetime at
   * all, but a token the margin still considers stale) would make the refresh
   * effect re-trigger itself forever: each answer produces a new config object,
   * which is this effect's dependency, and the new token would look stale again
   * on the next pass. One attempt per token is the correct unit.
   */
  const refreshAttemptedFor = useRef<string | null>(null)

  useEffect(() => {
    if (callback === 'idle') return
    let cancelled = false

    void (async () => {
      const result = await takeCallback(currentSearch())
      // The parameters are spent either way; leaving a `code` in the address bar
      // puts it in the next bookmark and screenshot for no benefit.
      clearCallbackFromUrl()
      if (cancelled) return

      // Unconditionally, and before any early return: a callback that produced
      // nothing usable must still stop the "正在完成登录" screen, or the app is
      // stuck on it for as long as the tab lives.
      setCallback('idle')

      if (result.kind === 'none') {
        // A `?code=` that was not an OAuth callback after all (or one already
        // spent): fall through to the normal first-run experience.
        setEditing(true)
        return
      }
      if (result.kind === 'error') {
        setNotice(result.message)
        setEditing(true)
        return
      }

      // Repository and branch are kept from an existing config: a refresh must
      // not quietly move the vault back to the default repository name.
      const next = configFromLogin(result.session, loadConfig() ?? undefined)
      saveConfig(next)
      setConfig(next)
      setEditing(false)
      setNotice(null)
    })()

    return () => {
      cancelled = true
    }
    // Runs once, for the load that carried the callback.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (!config || !needsRefresh(config)) return
    // One attempt per token: see `refreshAttemptedFor`. A second pass over the
    // same token can only repeat the same answer.
    if (refreshAttemptedFor.current === config.token) return
    refreshAttemptedFor.current = config.token

    let cancelled = false
    setRenewing(true)

    void (async () => {
      const refreshToken = config.refreshToken
      if (refreshToken === undefined) return
      const session = await refreshSession(refreshToken)
      if (cancelled) return
      setRenewing(false)
      // A failed renewal is not an error worth a banner: the token still works
      // until it lapses, and the session will say so then with a real message.
      if (session === null) return
      const next = configFromLogin(session, config)
      saveConfig(next)
      setConfig(next)
    })()

    return () => {
      cancelled = true
    }
  }, [config])

  const session = useMemo(
    () =>
      config
        ? new GitHubVaultSession({
            owner: config.owner,
            repo: config.repo,
            token: config.token,
            ...(config.branch ? { branch: config.branch } : {}),
            // Ciphertext only, so offline reading costs nothing in secrecy.
            cache: browserCacheArea(),
            // Images follow the storage the reader configured; without one they
            // keep going into the repository, exactly as before.
            ...(config.storage ? { media: createR2MediaStore(config.storage) } : {}),
          })
        : null,
    [config],
  )

  useEffect(() => {
    if (!session) return
    return () => session.dispose()
  }, [session])

  const handleSubmit = useCallback((next: WebConfig) => {
    saveConfig(next)
    setConfig(next)
    setEditing(false)
    setNotice(null)
  }, [])

  const handleDisconnect = useCallback(() => {
    // The remembered vault key, encrypted drafts and offline copies all belong to this device.
    session?.resetLocal()
    clearConfig()
    setConfig(null)
    setEditing(false)
  }, [session])

  /**
   * The same teardown, offered from the unlock gate.
   *
   * A wrong repository name or an expired token strands the user on a gate whose
   * settings panel is on the other side of the unlock — so the connection has to
   * be forgettable from the gate itself.
   */
  const handleResetConnection = useCallback(() => {
    handleDisconnect()
    setNotice(null)
  }, [handleDisconnect])

  if (callback === 'pending' || renewing) {
    return (
      <div className="fl-root">
        <div className="fl-gate">
          <div className="fl-gate-card" style={{ maxWidth: 420 }}>
            <div className="fl-gate-brand">
              <span className="fl-brand-dot" aria-hidden="true" />
              flomo
            </div>
            <h1 className="fl-gate-title">{renewing ? '正在续期登录…' : '正在完成 GitHub 登录…'}</h1>
            <p className="fl-gate-sub">稍等，正在和 GitHub 确认身份。</p>
          </div>
        </div>
      </div>
    )
  }

  if (!session || editing) {
    return (
      <SetupForm
        {...(config ? { initial: config } : {})}
        onSubmit={handleSubmit}
        notice={notice}
        {...(config ? { onCancel: () => setEditing(false) } : {})}
      />
    )
  }

  return (
    <FlomoApp
      session={session}
      routing="hash"
      releases={typeof __FLOMO_RELEASES__ === 'undefined' ? undefined : __FLOMO_RELEASES__}
      onResetConnection={handleResetConnection}
      tokenExpiresAt={config?.tokenExpiresAt ?? null}
      onEditConnection={() => setEditing(true)}
      renderSettingsExtra={() => {
        // Re-checked here rather than relying on the narrowing above, which
        // does not survive into a closure that runs after this render.
        if (!config) return null
        // The expiry banner is about the pasted PAT; an OAuth token renews
        // itself before it lapses, so a date on file would only worry people.
        const days = config.auth === 'oauth' ? null : tokenDaysLeft(config.tokenExpiresAt)
        const expiryNote =
          days === null
            ? null
            : days <= 0
              ? '，已过期'
              : days === 1
                ? '，明天到期'
                : `，剩余 ${days} 天`
        return (
          <div className="fl-card-lg" style={{ marginTop: 16 }}>
            <div className="fl-recovery-title" style={{ color: 'var(--flomo-text)' }}>
              数据仓库
            </div>
            <p className="fl-review-note" style={{ marginTop: 10 }}>
              {config.owner}/{config.repo}
              {config.branch ? ` @ ${config.branch}` : ''}
            </p>
            {config.auth !== 'oauth' && config.tokenExpiresAt ? (
              <p className="fl-review-note" style={{ marginTop: 6 }}>
                令牌到期日：{config.tokenExpiresAt}
                {expiryNote}
              </p>
            ) : null}
            <p className="fl-recovery-hint">
              {config.auth === 'oauth'
                ? `已用 GitHub 账号 ${config.login ?? config.owner} 登录。`
                : '使用手动填写的访问令牌。'}
            </p>
            <div style={{ display: 'flex', gap: 8, marginTop: 12, flexWrap: 'wrap' }}>
              <button type="button" className="fl-button" onClick={() => setEditing(true)}>
                修改连接
              </button>
              {oauthConfigured() ? (
                <button
                  type="button"
                  className="fl-button"
                  onClick={() => {
                    void beginLogin()
                  }}
                >
                  重新用 GitHub 登录
                </button>
              ) : (
                <a
                  className="fl-button"
                  href={TOKEN_CREATE_URL}
                  target="_blank"
                  rel="noreferrer"
                >
                  去 GitHub 创建新令牌
                </a>
              )}
              <button
                type="button"
                className="fl-button fl-button-danger"
                onClick={handleDisconnect}
              >
                断开并清除本机凭据
              </button>
            </div>
            <p className="fl-recovery-hint">
              断开会清除本机凭据、当前库的缓存和本机草稿。请先保存草稿，仓库里的笔记不受影响。
            </p>
          </div>
        )
      }}
      renderMediaSettings={() => {
        if (!config) return null
        const saveStorage = (storage: StorageConfig | null): void => {
          const next: WebConfig = { ...config }
          if (storage === null) delete next.storage
          else next.storage = storage
          saveConfig(next)
          setConfig(next)
        }
        return (
          <div className="fl-card-lg">
            <div className="fl-recovery-title" style={{ color: 'var(--flomo-text)' }}>
              图片处理
            </div>
            <p className="fl-review-note" style={{ marginTop: 8 }}>
              图片仍会先在本地加密再上传。这里选择新图放到哪里（对象存储或仓库）、
              把仓库里的旧图迁到桶里，以及把旧格式重新压成 WebP、查看当前占用。
            </p>
            <StorageForm initial={config.storage} onSave={saveStorage} />
            {config.storage === undefined ? null : (
              <MediaMigration session={session} enabled />
            )}
            <MediaRecompress session={session} />
          </div>
        )
      }}
    />
  )
}
