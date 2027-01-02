/**
 * The web app root: connection settings, then the shared flomo shell.
 *
 * @module @flomo/web/App
 */

import type * as React from 'react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { createR2MediaStore, GitHubContentsStore } from '@flomo/core'
import { FlomoApp, GitHubVaultSession, browserCacheArea, tokenDaysLeft, type FlomoAppProps } from '@flomo/ui'

import { backgroundIndex } from './background-index.ts'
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
  // React StrictMode may replay this effect, but OAuth state is single use.
  const loginRequest = useRef<ReturnType<typeof takeCallback> | null>(null)

  useEffect(() => {
    if (callback === 'idle') return
    let cancelled = false

    void (async () => {
      const result = await (loginRequest.current ??= takeCallback(currentSearch()))
      if (cancelled) return
      // The parameters are spent either way; leaving a `code` in the address bar
      // puts it in the next bookmark and screenshot for no benefit.
      clearCallbackFromUrl()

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
      const check = await new GitHubContentsStore(next).verifyAccess()
      if (cancelled) return
      if (!check.ok) {
        setNotice(check.reason === 'bad-token' ? 'GitHub 登录已失效，请重新登录。' : check.message ?? '连接校验失败，请重试。')
        setEditing(true)
        return
      }
      saveConfig(next)
      setConfig(next)
      setEditing(false)
      setNotice(null)
    })().catch(() => {
      if (cancelled) return
      setNotice('无法完成 GitHub 登录，请重试。')
      setEditing(true)
    }).finally(() => {
      if (cancelled) return
      loginRequest.current = null
      setCallback('idle')
    })

    return () => {
      cancelled = true
    }
    // Runs once, for the load that carried the callback.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const connection = useMemo(() => {
    if (!config) return null
    let latest = config
    let renewal: Promise<string | null> | undefined
    // Only the cloud probe waits for OAuth. A renewal must never remount an
    // editor that has started accepting changes from the local snapshot.
    const renew = async () => {
      if (!latest.refreshToken || !needsRefresh(latest)) return null
      const renewed = await refreshSession(latest.refreshToken)
      if (!renewed || renewed.login.toLowerCase() !== latest.owner.toLowerCase()) return null
      const next = { ...configFromLogin(renewed, latest), storage: latest.storage }
      const current = loadConfig()
      if (current?.token === latest.token && current.owner === latest.owner &&
          current.repo === latest.repo && current.branch === latest.branch) saveConfig(next)
      latest = next
      return next.token
    }
    const session = new GitHubVaultSession({
      owner: config.owner, repo: config.repo, token: config.token, branch: config.branch,
      cache: browserCacheArea(),
      ...(config.auth === 'oauth' && { renew: () => renewal ??= renew().finally(() => { renewal = undefined }) }),
      ...(config.storage && { media: createR2MediaStore(config.storage) }),
    })
    return { session, get current() { return latest } }
  }, [config])
  const session = connection?.session

  useEffect(() => {
    if (!session) return
    const stop = backgroundIndex(session)
    return () => { stop(); session.dispose() }
  }, [session])

  const handleSubmit = useCallback((next: WebConfig) => {
    saveConfig(next)
    setConfig(next)
    setEditing(false)
    setNotice(null)
  }, [])

  const handleDisconnect = useCallback(async () => {
    if (await session?.hasLocalEdits() && !window.confirm('本机有草稿、图片或其他待同步的内容。断开后将永久清除这些内容和本机历史。仍要断开吗？')) return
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

  if (callback === 'pending') {
    return (
      <div className="fl-root">
        <div className="fl-gate">
          <div className="fl-gate-card" style={{ maxWidth: 420 }}>
            <div className="fl-gate-brand">
              <span className="fl-brand-dot" aria-hidden="true" />
              flomo
            </div>
            <h1 className="fl-gate-title">正在完成 GitHub 登录…</h1>
            <p className="fl-gate-sub">稍等，正在和 GitHub 确认身份。</p>
          </div>
        </div>
      </div>
    )
  }

  if (!session || editing) {
    return (
      <SetupForm
        {...(connection ? { initial: connection.current } : {})}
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
              断开会清除本机凭据、当前库的缓存、草稿、历史版本和待同步的改动。请先保存并同步，仓库里的笔记不受影响。
            </p>
          </div>
        )
      }}
      renderMediaSettings={() => {
        if (!config) return null
        const saveStorage = (storage: StorageConfig | null): void => {
          const next: WebConfig = { ...(connection?.current ?? config) }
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
