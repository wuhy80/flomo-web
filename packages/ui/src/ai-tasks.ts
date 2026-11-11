/**
 * AI 任务拆分:把一段会议纪要或长文本交给已配置的 AI 服务,拆成结构化的
 * 任务草稿,供用户确认后批量创建。
 *
 * 复用 AI 洞察的通道——同一个 OpenAI 兼容端点、同一份设置页配置、浏览器
 * 直连。粘贴的文本会以明文发给所配置的服务商,与洞察页同一句提醒。
 *
 * @module @flomo/ui/ai-tasks
 */

import type { AiConfig } from './ai-insights.ts'

/** The priority values a split draft may carry. */
export type SplitPriority = 'P1' | 'P2' | 'P3'

/** One task the AI proposed, editable before creation. */
export interface SplitDraft {
  title: string
  notes?: string
  priority?: SplitPriority
  /** `YYYY-MM-DD`, already resolved from relative phrases by the model. */
  due?: string
  /** Subtasks hanging under the main task, one level deep. */
  subtasks: Array<{ title: string }>
}

/** The system prompt: extract action items, output strict JSON, invent nothing. */
export const SPLIT_PROMPT =
  '你是一个任务拆分助手。用户会给你一段会议纪要或工作笔记,请提取其中所有可执行的行动项,拆分成结构化任务。' +
  '要求:\n' +
  '1. 只输出一个 JSON 对象,不要输出任何解释文字、前后缀或代码块标记。\n' +
  '2. 格式:{"tasks":[{"title":"任务标题,一句话不超过40字","notes":"补充说明,markdown,可选,没有就省略","priority":"P1 或 P2 或 P3,可选","due":"YYYY-MM-DD,可选","subtasks":[{"title":"子任务标题"}]}]}\n' +
  '3. 只提取明确要做的行动项,相关的行动项合并为一个主任务加若干子任务;不要编造纪要中没有的承诺;讨论过程和结论不是任务。\n' +
  '4. priority 按紧急程度判断,拿不准就省略。\n' +
  '5. due 根据"今天/明天/下周三/月底"等表达推算,以用户消息里给出的今天日期为基准;推算不出来就省略。\n' +
  '6. subtasks 每个元素只有 title 字段;没有子任务就省略该字段。'

/**
 * Assemble the chat messages for one split run.
 * @param text - the pasted meeting notes.
 * @param todayKey - today's `YYYY-MM-DD`, so relative dates resolve locally.
 * @returns the messages array for the chat-completions call.
 */
export function buildSplitMessages(text: string, todayKey: string): Array<{ role: string; content: string }> {
  return [
    { role: 'system', content: SPLIT_PROMPT },
    { role: 'user', content: `今天是 ${todayKey}。\n\n以下是需要拆分的纪要:\n\n${text}` },
  ]
}

/** Longest title the UI can reasonably show; longer ones are clamped. */
const MAX_TITLE_CHARS = 120
/** Longest notes body kept; the model occasionally rambles. */
const MAX_NOTES_CHARS = 2000
/** Most tasks and subtasks accepted from one run. */
const MAX_TASKS = 30
const MAX_SUBTASKS = 20

/** A loosely-typed task object straight out of the model's JSON. */
interface RawSplitTask {
  title?: unknown
  notes?: unknown
  priority?: unknown
  due?: unknown
  subtasks?: unknown
}

/**
 * Parse the model's reply into editable drafts.
 *
 * The reply is expected to be strict JSON, but models wrap it in ```json
 * fences or lead with a sentence — the parser strips fences, takes the first
 * balanced block, and sanitizes every field: titles must be non-empty
 * strings, priorities and dates must pass whitelist checks, and anything
 * malformed is dropped rather than rejected wholesale.
 * @param content - the raw model reply.
 * @returns the sanitized drafts; empty when nothing usable survived.
 */
export function parseSplitResponse(content: string): SplitDraft[] {
  const json = extractJsonBlock(content)
  if (json === null) throw new Error('AI 返回的内容里没有找到任务 JSON,请重试。')
  let parsed: unknown
  try {
    parsed = JSON.parse(json)
  } catch {
    throw new Error('AI 返回的 JSON 无法解析,请重试一次。')
  }
  const wrapper = parsed !== null && typeof parsed === 'object' ? (parsed as { tasks?: unknown }).tasks : undefined
  const rawTasks: unknown[] = Array.isArray(wrapper) ? wrapper : Array.isArray(parsed) ? parsed : []
  const drafts: SplitDraft[] = []
  for (const raw of rawTasks.slice(0, MAX_TASKS)) {
    const draft = sanitizeTask(raw)
    if (draft !== null) drafts.push(draft)
  }
  return drafts
}

/**
 * Call the configured provider to split pasted notes into drafts.
 * @param config - the AI service settings from the settings page.
 * @param text - the pasted meeting notes.
 * @param todayKey - today's `YYYY-MM-DD`, the base for relative dates.
 * @returns the sanitized drafts; rejects with a readable message on failure.
 */
export async function requestTaskSplit(
  config: AiConfig,
  text: string,
  todayKey: string,
): Promise<SplitDraft[]> {
  const response = await fetch(`${config.baseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${config.apiKey}`,
    },
    body: JSON.stringify({
      model: config.model,
      messages: buildSplitMessages(text, todayKey),
      temperature: 0.3,
      stream: false,
    }),
  })
  if (!response.ok) {
    const body = await response.text().catch(() => '')
    throw new Error(`AI 服务返回 ${response.status}：${body.slice(0, 200)}`)
  }
  const data = (await response.json()) as { choices?: Array<{ message?: { content?: string } }> }
  const reply = data.choices?.[0]?.message?.content
  if (typeof reply !== 'string' || reply === '') throw new Error('AI 服务返回了空结果。')
  return parseSplitResponse(reply)
}

/** Take the first balanced `{...}` or `[...]` block, skipping ``` fences and
 *  prose. An unterminated block is handed to JSON.parse so truncation reads
 *  as "无法解析" rather than "没有 JSON". */
function extractJsonBlock(content: string): string | null {
  const body = content.replace(/```(?:json)?/gi, '```')
  const start = body.search(/[{\[]/)
  if (start === -1) return null
  const open = body[start]
  const close = open === '{' ? '}' : ']'
  let depth = 0
  let inString = false
  let escaped = false
  for (let at = start; at < body.length; at += 1) {
    const ch = body[at]
    if (escaped) {
      escaped = false
      continue
    }
    if (ch === '\\') {
      escaped = true
      continue
    }
    if (ch === '"') {
      inString = !inString
      continue
    }
    if (inString) continue
    if (ch === open) depth += 1
    else if (ch === close) {
      depth -= 1
      if (depth === 0) return body.slice(start, at + 1)
    }
  }
  return body.slice(start)
}

/** Sanitize one raw task; null when it has no usable title. Subtasks are
 *  strict: only `{title}` objects count, bare strings are model noise. */
function sanitizeTask(raw: unknown): SplitDraft | null {
  if (raw === null || typeof raw !== 'object') return null
  const rawTask = raw as RawSplitTask
  const title = clampString(rawTask.title, MAX_TITLE_CHARS)
  if (title === '') return null
  const notes = clampString(rawTask.notes, MAX_NOTES_CHARS)
  const priority = readPriority(rawTask.priority)
  const due = readDue(rawTask.due)
  const subtasks: Array<{ title: string }> = []
  if (Array.isArray(rawTask.subtasks)) {
    for (const rawSub of rawTask.subtasks.slice(0, MAX_SUBTASKS)) {
      if (rawSub === null || typeof rawSub !== 'object') continue
      const subTitle = clampString((rawSub as RawSplitTask).title, MAX_TITLE_CHARS)
      if (subTitle !== '') subtasks.push({ title: subTitle })
    }
  }
  const draft: SplitDraft = { title, subtasks }
  if (notes !== '') draft.notes = notes
  if (priority !== undefined) draft.priority = priority
  if (due !== undefined) draft.due = due
  return draft
}

function clampString(value: unknown, max: number): string {
  if (typeof value !== 'string') return ''
  const trimmed = value.trim()
  return trimmed === '' ? '' : trimmed.slice(0, max)
}

function readPriority(value: unknown): SplitPriority | undefined {
  if (typeof value !== 'string') return undefined
  const normalized = value.trim().toUpperCase()
  return normalized === 'P1' || normalized === 'P2' || normalized === 'P3'
    ? (normalized as SplitPriority)
    : undefined
}

function readDue(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return /^\d{4}-\d{2}-\d{2}$/.test(trimmed) ? trimmed : undefined
}
