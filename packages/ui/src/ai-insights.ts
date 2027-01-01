/**
 * AI 洞察：perspectives, corpus assembly, and local storage for config/history.
 *
 * The design point is that the app has no server: the browser holds the
 * decrypted notes after unlock and calls an **OpenAI-compatible** chat
 * completions endpoint directly (DeepSeek, an OpenCode-style gateway, GLM's
 * open platform, anything speaking that protocol). The user brings their own
 * API key. The key, consent and last ten results share this vault's local
 * encrypted preferences. An explicit run still sends plaintext to the provider.
 *
 * @module @flomo/ui/ai-insights
 */

import { dayOf } from '@flomo/core'
import type { Memo } from '@flomo/core'
import type { EditorDrafts } from './editor-drafts.ts'

/** One analysis perspective: the what, the why, and the prompt that drives it. */
export interface Perspective {
  id: string
  name: string
  emoji: string
  by: string
  desc: string
  /** The system prompt sent with the notes. */
  prompt: string
}

/** The built-in perspectives, mirroring flomo's menu. */
export const PERSPECTIVES: readonly Perspective[] = [
  {
    id: 'default',
    name: '默认洞察',
    emoji: '🧠',
    by: 'flomo',
    desc: '挖掘笔记背后隐藏的思维模式与深层内在关注点',
    prompt:
      '你是一位善于从笔记中发现规律的思考伙伴。用户会给你一段时间内的全部笔记。请：' +
      '1) 挖掘笔记背后反复出现的思维模式与深层关注点；' +
      '2) 指出用户自己可能没有意识到的习惯与惯性；' +
      '3) 给出 2-3 条具体可行的下一步建议。' +
      '用中文输出，使用 Markdown 小标题组织结构；引用笔记原文时用引号标注。',
  },
  {
    id: 'values',
    name: '价值澄清',
    emoji: '⚖️',
    by: '@shaonan',
    desc: '从笔记里找出你真正看重的东西，从混乱的想法中提炼价值观',
    prompt:
      '你是一位价值观教练。用户会给你一段时间内的笔记。请从混乱的日常记录中提炼出' +
      '用户真正看重的东西：1) 归纳 3-5 条核心价值观，每条附上笔记中的证据（引用原文）；' +
      '2) 指出言行不一致的地方——嘴上看重 A、时间却花在 B 上的例子；' +
      '3) 用一段话总结"如果把注意力只放在一件事上，应该是什么"。' +
      '用中文输出，使用 Markdown 小标题组织结构。',
  },
  {
    id: 'inversion',
    name: '逆向思考',
    emoji: '↩️',
    by: 'flomo',
    desc: '通过芒格的逆向思维来考察笔记中的关键问题',
    prompt:
      '你运用查理·芒格的逆向思维来考察用户的笔记："反过来想，总是反过来想。"请：' +
      '1) 从笔记中归纳用户正在努力的 2-4 个领域；' +
      '2) 对每个领域回答：基于笔记中暴露的行为模式，**怎样做一定会失败**？列出具体的失败路径（引用笔记作为证据）；' +
      '3) 把失败路径反过来，给出一张"避免清单"。' +
      '用中文输出，使用 Markdown 小标题组织结构，语气直接、不奉承。',
  },
  {
    id: 'second-order',
    name: '二阶思维',
    emoji: '🪜',
    by: '@shaonan',
    desc: '从笔记中识别出问题，并提炼出问题之上的二阶思考',
    prompt:
      '你运用霍华德·马克斯的二阶思维来审视用户的笔记。请：' +
      '1) 从笔记中识别出用户记录的关键问题与决定；' +
      '2) 对每一个推演：一阶后果（直接发生什么）→ 二阶后果（然后呢？别人会怎么反应？一年后呢？）；' +
      '3) 指出哪些记录说明用户只想到一阶就停下了，并补全缺失的二阶思考。' +
      '用中文输出，使用 Markdown 小标题组织结构。',
  },
  {
    id: 'cbt',
    name: 'CBT 疗法',
    emoji: '🧩',
    by: 'flomo',
    desc: '识别笔记中的思维陷阱并提供具体的改善建议',
    prompt:
      '你以认知行为疗法（CBT）的视角阅读用户的笔记。请：' +
      '1) 识别笔记中的自动化思维与常见认知扭曲（灾难化、非黑即白、过度概括、读心术等），每条引用原文并对应该扭曲类型；' +
      '2) 对最突出的两条，给出认知重构的具体示例（事实是什么 → 想法是什么 → 更平衡的想法是什么）；' +
      '3) 给出可以在下周练习的 2-3 个小行动。' +
      '结尾提醒：这是自我观察工具，不是医疗建议；如果情绪困扰持续，请寻求专业帮助。' +
      '用中文输出，使用 Markdown 小标题组织结构。',
  },
  {
    id: 'mbti',
    name: 'MBTI 分析',
    emoji: '🎭',
    by: 'flomo',
    desc: '从你的笔记内容中解读真实的 MBTI 人格倾向',
    prompt:
      '你基于笔记内容推断用户的 MBTI 人格倾向。请对四个维度逐一分析：' +
      'E/I（能量来源）、S/N（信息偏好）、T/F（决策方式）、J/P（生活方式），' +
      '每个维度：给出倾向判断 + 引用笔记中支持该判断的具体证据 + 标注该判断的置信度（高/中/低）。' +
      '最后综合一个类型假说，并明确提醒：这只是基于有限笔记样本的推测，不是人格测试。' +
      '用中文输出，使用 Markdown 小标题组织结构。',
  },
]

/** How many recent notes a run sends, and the labels shown for each choice. */
export const SCOPE_OPTIONS: ReadonlyArray<{ label: string; limit: number | null }> = [
  { label: '最近 50 条', limit: 50 },
  { label: '最近 200 条', limit: 200 },
  { label: '全部笔记', limit: null },
]

/** Longest single note body sent to the model; longer notes are truncated. */
const MAX_NOTE_CHARS = 2000

/**
 * Assemble the notes into one user message.
 * @param memos - the corpus, newest first as the session provides it.
 * @param limit - how many recent notes to include; null for all.
 * @param tag - optional tag filter applied before the limit.
 * @returns the formatted message text.
 */
export function buildCorpus(memos: readonly Memo[], limit: number | null, tag?: string): string {
  return prepareCorpus(memos, limit, tag)?.text ?? ''
}

/** Use the exact same snapshot for the disclosure and the outgoing request. */
export function prepareCorpus(memos: readonly Memo[], limit: number | null, tag?: string) {
  const pool = tag === undefined ? memos : memos.filter((memo) => memo.tags.includes(tag))
  const chosen = (limit === null ? pool : pool.slice(0, limit)).filter(
    (memo) => memo.content.trim() !== '',
  )
  const newest = chosen[0]
  const oldest = chosen[chosen.length - 1]
  if (!newest || !oldest) return undefined
  const blocks = chosen.map((memo) => {
    const body =
      memo.content.length > MAX_NOTE_CHARS
        ? `${memo.content.slice(0, MAX_NOTE_CHARS)}…（本条过长已截断）`
        : memo.content
    const tags = memo.tags.length > 0 ? ` ${memo.tags.map((tag) => `#${tag}`).join(' ')}` : ''
    return `#### ${dayOf(memo.createdAt)}${tags}\n${body}`
  })
  const span = `（共收录 ${chosen.length} 条，最新为 ${dayOf(newest.createdAt)}，最早为 ${dayOf(oldest.createdAt)}）`
  return { count: chosen.length, text: `以下是用户 ${span} 的笔记：\n\n${blocks.join('\n\n')}` }
}

/**
 * One-tap provider presets. Every entry is verified to answer browser
 * preflights with CORS headers — opencode's gateway, for one, does not, so a
 * plan key behind it cannot be used from a web page directly.
 */
export const AI_PRESETS: ReadonlyArray<{ name: string; baseUrl: string; model: string; hint?: string }> = [
  {
    name: '智谱 GLM',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    model: 'glm-4.5-flash',
    hint: 'glm-4.5-flash 免费，注册 open.bigmodel.cn 即得 API Key',
  },
  {
    name: 'DeepSeek 官方',
    baseUrl: 'https://api.deepseek.com',
    model: 'deepseek-chat',
    hint: 'platform.deepseek.com 充值后生成 Key，按量计费',
  },
  {
    name: 'Moonshot Kimi',
    baseUrl: 'https://api.moonshot.cn/v1',
    model: 'moonshot-v1-8k',
    hint: 'platform.moonshot.cn 生成 Key',
  },
]

/** The AI provider settings a user configures in 设置. */
export interface AiConfig {
  /** OpenAI-compatible base URL, no trailing slash — e.g. https://api.deepseek.com */
  baseUrl: string
  /** The API key of the configured provider. */
  apiKey: string
  /** The model name, e.g. deepseek-chat. */
  model: string
}

const CONFIG = 'ai-config'
const HISTORY = 'ai-insights'
const CONSENT = 'ai-insight-consent'

/** The DeepSeek defaults; any OpenAI-compatible endpoint works by overwriting. */
export const DEFAULT_AI_CONFIG: AiConfig = {
  baseUrl: 'https://api.deepseek.com',
  apiKey: '',
  model: 'deepseek-chat',
}

type AiStore = Pick<EditorDrafts, 'preference' | 'savePreference'>

function configFrom(value: unknown): AiConfig {
  const saved = value as Partial<AiConfig> | null
  const baseUrl = typeof saved?.baseUrl === 'string' ? saved.baseUrl.trim().replace(/\/+$/, '') : ''
  return {
    baseUrl: baseUrl || DEFAULT_AI_CONFIG.baseUrl,
    model: typeof saved?.model === 'string' && saved.model.trim() ? saved.model.trim() : DEFAULT_AI_CONFIG.model,
    apiKey: typeof saved?.apiKey === 'string' ? saved.apiKey.trim() : '',
  }
}

export function loadAiConfig(store?: AiStore) {
  return configFrom(store?.preference(CONFIG, null))
}

export function saveAiConfig(config: AiConfig, store: AiStore) {
  return store.savePreference(CONFIG, configFrom(config))
}

/** Consent follows the actual destination, including a gateway's path. */
export function hasInsightConsent(config: AiConfig, store?: AiStore) {
  return store?.preference<string>(CONSENT, '') === config.baseUrl
}

export function rememberInsightConsent(config: AiConfig, store: AiStore) {
  return store.savePreference(CONSENT, config.baseUrl)
}

/** One stored insight result. */
export interface StoredInsight {
  /** Run identifier: the completion timestamp in milliseconds. */
  id: number
  /** The perspective's id at run time. */
  perspectiveId: string
  /** The perspective's name at run time, kept for display. */
  perspectiveName: string
  /** Human description of the scope that was sent. */
  scopeLabel: string
  /** The model's full answer. */
  content: string
  /** Set once the insight has been saved as a memo, so the UI never duplicates it. */
  savedAt?: number
}

export const MAX_HISTORY = 10

function isStoredInsight(value: unknown): value is StoredInsight {
  const v = value as Partial<StoredInsight> | null
  return typeof v?.id === 'number' && Number.isFinite(v.id) &&
    typeof v.perspectiveId === 'string' && typeof v.perspectiveName === 'string' &&
    typeof v.scopeLabel === 'string' && typeof v.content === 'string' &&
    (v.savedAt === undefined || typeof v.savedAt === 'number')
}

export function loadHistory(store?: AiStore): StoredInsight[] {
  const history = store?.preference<unknown>(HISTORY, null)
  return Array.isArray(history) ? history.filter(isStoredInsight).slice(0, MAX_HISTORY) : []
}

export function addHistory(insight: StoredInsight, store: AiStore) {
  return store.savePreference(HISTORY, [insight, ...loadHistory(store)].slice(0, MAX_HISTORY))
}

export function removeHistory(id: number, store: AiStore) {
  return store.savePreference(HISTORY, loadHistory(store).filter(item => item.id !== id))
}

export function markInsightSaved(id: number, store: AiStore) {
  return store.savePreference(HISTORY, loadHistory(store).map(item =>
    item.id === id && item.savedAt === undefined ? { ...item, savedAt: Date.now() } : item))
}

type LegacyArea = Pick<Storage, 'getItem' | 'removeItem'>
const LEGACY_CONFIG = 'flomo-sim:ai:v1'
const LEGACY_HISTORY = 'flomo-sim:insights:v1'

function legacyArea() {
  try { return globalThis.localStorage } catch { return undefined }
}

/** The v1 keys were global and unencrypted. Claim them only on a full
 * unlock. Never replace an existing vault preference with a different v1
 * value, or delete a legacy value changed in another tab during sealing. */
export async function migrateAiPreferences(store: AiStore, area: LegacyArea | undefined = legacyArea(), signal?: AbortSignal) {
  if (!area) return true
  const migrate = async (key: string, name: string) => {
    try {
      const raw = area.getItem(key)
      if (raw === null) return true
      const parsed: unknown = JSON.parse(raw)
      if (name === CONFIG) {
        if (!parsed || typeof parsed !== 'object' || !('apiKey' in parsed) || typeof parsed.apiKey !== 'string') return false
      } else if (!Array.isArray(parsed) || !parsed.every(isStoredInsight)) return false
      const next = name === CONFIG ? configFrom(parsed) : parsed
      const existing = store.preference<unknown>(name, undefined)
      if (existing !== undefined && JSON.stringify(existing) !== JSON.stringify(next)) return false
      if (!await store.savePreference(name, next)) return false
      const current = area.getItem(key)
      if (current !== raw) return current === null
      area.removeItem(key)
      return area.getItem(key) === null
    } catch {
      return false
    }
  }
  const run = async () => {
    if (signal?.aborted) return false
    const results = await Promise.all([migrate(LEGACY_CONFIG, CONFIG), migrate(LEGACY_HISTORY, HISTORY)])
    return results.every(Boolean)
  }
  try {
    // Two tabs may unlock different vaults simultaneously. Pick a single
    // recipient where Web Locks is available and read v1 under that lock.
    if (area.getItem(LEGACY_CONFIG) === null && area.getItem(LEGACY_HISTORY) === null) return true
    if (typeof window !== 'undefined' && window.navigator.locks) {
      return await window.navigator.locks.request('flomo-sim:ai-migration', { signal }, run)
    }
    return await run()
  } catch {
    return false
  }
}
