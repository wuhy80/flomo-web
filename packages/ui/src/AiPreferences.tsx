import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { AI_PRESETS, DEFAULT_AI_CONFIG, loadAiConfig, migrateAiPreferences, saveAiConfig, type AiConfig } from './ai-insights.ts'
import { EditorDrafts } from './editor-drafts.ts'
import type { FlomoSession } from './session.ts'

interface Preferences {
  config: AiConfig
  store?: EditorDrafts
  persistent?: boolean
  warning?: string
  refresh: () => void
}
export const AiContext = createContext<Preferences>({ config: DEFAULT_AI_CONFIG, refresh: () => {} })

/** Bind settings to a single unlocked session. A host that never shares
 * the vault key may still use AI, but only in memory until it locks. */
export function useAiPreferences(session?: FlomoSession): Preferences {
  const store = useMemo(() => session ? session.drafts ?? new EditorDrafts(undefined, 'ai-memory') : undefined, [session])
  const [revision, update] = useState(0)
  const refresh = useCallback(() => update(n => n + 1), [])
  const [warning, warn] = useState('')
  useEffect(() => {
    warn('')
    if (!session?.drafts) return
    const controller = new AbortController()
    const drafts = session.drafts
    const config = drafts.get('pref:ai-config')
    const history = drafts.get('pref:ai-insights')
    void migrateAiPreferences(drafts, undefined, controller.signal).then(ok => {
      if (controller.signal.aborted) return
      if (!ok) warn('旧版 AI 数据未能全部迁移，本机仍有明文副本。当前笔记库中已有的配置和历史会保留。')
      if (config !== drafts.get('pref:ai-config') || history !== drafts.get('pref:ai-insights')) refresh()
    })
    return () => controller.abort()
  }, [session, refresh])
  const persistent = !!session?.drafts
  return useMemo(() => ({ config: loadAiConfig(store), store, persistent, warning, refresh }),
    [store, persistent, revision, warning, refresh])
}

export function AiSettings() {
  const { config, store, persistent, warning, refresh } = useContext(AiContext)
  const [editing, setEditing] = useState<AiConfig>()
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState('')
  const value = editing ?? config
  const change = (patch: Partial<AiConfig>) => {
    setEditing({ ...value, ...patch })
    setMessage('')
  }
  const save = async () => {
    if (!store || saving || !value.apiKey.trim()) return
    setSaving(true)
    const write = saveAiConfig(value, store)
    refresh()
    setEditing(undefined)
    const ok = await write
    setSaving(false)
    setMessage(ok ? '已加密保存到本机' : '无法加密保存到本机，设置仅本次解锁有效。')
  }
  return <div className="fl-card-lg" style={{ marginTop: 16 }}>
    <h3 className="fl-settings-title">AI 洞察服务</h3>
    <p className="fl-review-note">
      洞察、待办拆分和大纲整理会将所选内容以明文发送给你配置的服务。
      {persistent ? '密钥和最近 10 条洞察加密保存在本机，按笔记库分开存放。' : '当前环境无法加密存储，密钥和历史洞察仅本次解锁有效。'}
    </p>
    {warning && <p role="alert" className="fl-notice fl-notice-error">{warning}</p>}
    <div className="fl-insight-presets">
      {AI_PRESETS.map(preset => <button key={preset.name} type="button" className="fl-insight-scope-option"
        title={preset.hint} disabled={saving} onClick={() => change({ baseUrl: preset.baseUrl, model: preset.model })}>
        {preset.name}
      </button>)}
    </div>
    <label className="fl-field">
      <span className="fl-field-label">Base URL（不含 /chat/completions）</span>
      <input className="fl-input" value={value.baseUrl} disabled={saving} onChange={e => change({ baseUrl: e.target.value })}
        placeholder="https://api.deepseek.com" spellCheck={false} />
    </label>
    <label className="fl-field">
      <span className="fl-field-label">API Key</span>
      <input className="fl-input" type="password" value={value.apiKey} disabled={saving} onChange={e => change({ apiKey: e.target.value })}
        placeholder="sk-…" autoComplete="off" spellCheck={false} />
    </label>
    <label className="fl-field">
      <span className="fl-field-label">模型</span>
      <input className="fl-input" value={value.model} disabled={saving} onChange={e => change({ model: e.target.value })}
        placeholder="deepseek-chat" spellCheck={false} />
    </label>
    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
      <button type="button" className="fl-button fl-button-primary"
        disabled={saving || !store || !value.apiKey.trim() || !value.baseUrl.trim() || !value.model.trim()}
        onClick={() => void save()}>{saving ? '保存中…' : '保存 AI 设置'}</button>
      {message && <span className="fl-recovery-hint" role="status">{message}</span>}
    </div>
  </div>
}
