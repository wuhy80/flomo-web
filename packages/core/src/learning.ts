/** A daily reading is a portable Markdown memo. The JSON is only an inbox format. */
import { base64ToBytes } from './crypto.ts'
import { dayOf } from './time.ts'
import { parseTags } from './tags.ts'
import type { Memo } from './types.ts'

export const LEARNING_FORMAT = 'flomo-learning/v1'
export const LEARNING_LIMIT = 64 * 1024 + 620_000
export interface Illustration {
  /** One-based section number. Image data is local, never a hotlink. */
  after: number
  caption: string
  credit: string
  url?: string
  license?: string
  licenseUrl?: string
  webp: string
}
export const RATINGS = ['有点难', '刚刚好', '太简单'] as const
export type Rating = typeof RATINGS[number]
export interface Question { question: string; answer: string }
export interface Lesson {
  format: typeof LEARNING_FORMAT
  date: string
  title: string
  domain: string
  concept: string
  aliases: string[]
  lead: string
  sections: { heading: string; body: string }[]
  sources: { title: string; url: string }[]
  quiz: Question[]
  illustrations?: Illustration[]
}

export function validLessonDay(day: string): boolean {
  return /^\d{4}-\d\d-\d\d$/.test(day) && dayOf(new Date(day + 'T12:00:00')) === day
}

export function lessonDay(memo: Pick<Memo, 'tags'>): string | undefined {
  for (const tag of memo.tags) {
    if (!tag.startsWith('每日认知/')) continue
    const day = tag.slice(5).replaceAll('/', '-')
    if (validLessonDay(day) && tag === '每日认知/' + day.replaceAll('-', '/')) return day
  }
  return undefined
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('缺少文章字段')
  return value as Record<string, unknown>
}

function items(value: unknown, min: number, max: number, label: string) {
  if (!Array.isArray(value) || value.length < min || value.length > max) throw new Error(label)
  return value.map(record)
}

// Generated content must not add diary tags, embed remote media, or introduce
// links outside the explicit reading list. Each field occupies one Markdown line.
function line(input: unknown, max: number, label: string): string {
  const s = typeof input === 'string' ? input.trim() : ''
  if (!s || s.length > max || /[\p{Cc}#\[\]<>`]|https?:\/\/|^(?:[-*>] |[0-9]+\. )/iu.test(s)) {
    throw new Error(label + '需为单行纯文本，最多 ' + max + ' 字')
  }
  return s
}

function sourceUrl(value: unknown) {
  if (typeof value === 'string' && value.length < 1000 && /^https:\/\/[^\s<>()[\]"\\]+$/i.test(value)) {
    try {
      const url = new URL(value)
      if (url.hostname.includes('.') && !url.username && !url.password) return value
    } catch { /* Report a single, actionable validation error below. */ }
  }
  throw new Error('参考资料需要有效的 HTTPS 链接')
}

function pictures(value: unknown, count: number) {
  const seen = new Set<number>()
  return items(value, 1, 3, '每篇最多提供三张图').map(p => {
    if (typeof p.after !== 'number' || !Number.isInteger(p.after) || p.after < 1 || p.after > count ||
      seen.has(p.after)) throw new Error('每节最多插入一张图，请检查配图位置')
    seen.add(p.after)
    if (typeof p.webp !== 'string' || p.webp.length > 300_000 || !/^[a-z0-9+/]+=*$/i.test(p.webp)) {
      throw new Error('请使用压缩后的 WebP 配图')
    }
    const bytes = base64ToBytes(p.webp)
    const header = String.fromCharCode(...bytes.slice(0, 16))
    if (bytes.length < 24 || !header.startsWith('RIFF') || !/^WEBPVP8[ LX]$/.test(header.slice(8)) ||
      new DataView(bytes.buffer).getUint32(4, true) !== bytes.length - 8) throw new Error('配图不是有效的 WebP')
    const credit = line(p.credit, 160, '图片署名')
    if (!p.url && credit !== '原创示意图' && credit !== 'AI 生成') throw new Error('网络配图需提供出处链接')
    return { after: p.after, caption: line(p.caption, 120, '图注'), credit,
      ...(p.url ? { url: sourceUrl(p.url), license: line(p.license, 64, '图片许可'),
        licenseUrl: sourceUrl(p.licenseUrl) } : {}), webp: p.webp }
  }).sort((a, b) => a.after - b.after)
}

/** Validate the full document before any write, even for scheduled imports. */
export function parseLesson(text: string): Lesson {
  if (new TextEncoder().encode(text).length > LEARNING_LIMIT) throw new Error('图文包过大，请压缩配图')
  let raw: unknown
  try { raw = JSON.parse(text.replace(/^\uFEFF/, '')) } catch { throw new Error('无法解析文章 JSON') }
  const doc = record(raw)
  if (new TextEncoder().encode(JSON.stringify({ ...doc, illustrations: undefined })).length > 64 * 1024) {
    throw new Error('正文超过 64 KB')
  }
  if (doc.format !== LEARNING_FORMAT) throw new Error('请选择每日认知 JSON 文件')
  if (typeof doc.date !== 'string' || !validLessonDay(doc.date)) throw new Error('文章日期无效')
  const domain = line(doc.domain, 12, '领域')
  if (!/^[\p{L}\p{N}·]+$/u.test(domain)) throw new Error('领域不能包含空格或分隔符')
  const aliases = doc.aliases ?? []
  if (!Array.isArray(aliases) || aliases.length > 6) throw new Error('最多提供 6 个概念别名')
  const sources = items(doc.sources, 2, 5, '请提供 2 至 5 条参考资料').map(s => ({
    title: line(s.title, 160, '资料名称'), url: sourceUrl(s.url),
  }))
  const sections = items(doc.sections, 2, 6, '正文需要 2 至 6 节').map(s => {
    const heading = line(s.heading, 64, '小标题')
    if (['三道自测', '参考资料', '我的自测记录'].includes(heading)) throw new Error('正文小标题与保留栏目重名')
    return { heading, body: line(s.body, 1200, '段落') }
  })
  const quiz = items(doc.quiz, 3, 3, '需要三道自测题').map(q => ({
    question: line(q.question, 240, '问题'), answer: line(q.answer, 600, '参考答案'),
  }))
  if (new Set(sources.map(s => s.url)).size !== sources.length) throw new Error('参考资料重复')
  if (new Set(quiz.map(q => q.question)).size !== 3) throw new Error('自测题重复')
  return {
    format: LEARNING_FORMAT, date: doc.date, title: line(doc.title, 72, '标题'),
    domain, concept: line(doc.concept, 36, '概念'), lead: line(doc.lead, 300, '引言'),
    aliases: aliases.map(a => line(a, 64, '概念别名')),
    sections, sources, quiz,
    ...(doc.illustrations === undefined ? {} : { illustrations: pictures(doc.illustrations, sections.length) }),
  }
}

const quizMarker = '\n\n## 三道自测\n\n'
const feedbackMarker = '\n\n## 我的自测记录\n\n'

export function lessonMemo(lesson: Lesson, media: string[] = []): Memo {
  const { date, domain, title, concept, lead, sections, sources, quiz } = lesson
  const content = [
    '# ' + title,
    '#每日认知/' + date.replaceAll('-', '/') + ' #认知领域/' + domain,
    '核心概念：' + concept,
    ...(lesson.aliases.length ? ['又称：' + lesson.aliases.join('、')] : []),
    '> ' + lead,
    ...sections.map((s, i) => {
      const text = '## ' + s.heading + '\n\n' + s.body
      const index = lesson.illustrations?.findIndex(p => p.after === i + 1) ?? -1
      const picture = lesson.illustrations?.[index]
      const ref = media[index]
      if (!picture || !ref) return text
      const credit = picture.url
        ? '[' + picture.credit + '](' + picture.url + ') · [' + picture.license + '](' + picture.licenseUrl + ')'
        : picture.credit
      return text + '\n\n![' + picture.caption + '](' + ref + ')\n\n图 ' + (index + 1) + '　' + picture.caption + ' · ' + credit
    }),
    '## 参考资料',
    sources.map(s => '- [' + s.title + '](' + s.url + ')').join('\n'),
    '## 三道自测',
    ...quiz.map((q, i) => (i + 1) + '. ' + q.question + '\n   - 参考思路：' + q.answer),
  ].join('\n\n')
  const stamp = new Date(date + 'T08:00:00').toISOString()
  return { id: 'learning-' + date, createdAt: stamp, updatedAt: stamp, editorMode: 'markdown',
    content, tags: parseTags(content) }
}

export interface Reflection { rating: Rating; answers: string[] }
export interface Reading {
  memo: Memo
  day: string
  title: string
  domain: string
  concept: string
  body: string
  quiz: Question[]
  feedback?: Reflection
}

function readFeedback(value: string): Reflection | undefined {
  const [rating, ...answers] = value.split('\n\n')
  const match = RATINGS.find(r => rating === '阅读感受：' + r)
  if (!match || answers.length !== 3 || !answers.every((s, i) =>
    s.startsWith('> ' + (i + 1) + '. ') && !/\n(?!> )/.test(s))) return
  return { rating: match, answers: answers.map(s => s.slice(5).replaceAll('\n> ', '\n')) }
}

/** Only rewrite a recognized, machine-formatted suffix. A hand-edited note
 * always remains readable, including any text appended in the normal editor. */
export function readingOf(memo: Memo): Reading | undefined {
  const day = lessonDay(memo)
  if (!day) return
  const title = memo.content.match(/^# (.+)$/m)?.[1] ?? '每日认知 · ' + day
  const domain = memo.tags.find(tag => tag.startsWith('认知领域/'))?.slice(5) || '其他'
  const concept = memo.content.match(/^核心概念：(.+)$/m)?.[1] ?? title
  const fallback = { memo, day, title, concept, domain, body: memo.content, quiz: [] }
  const [article, test, more] = memo.content.split(quizMarker)
  if (!article || !test || more !== undefined) return fallback
  const [questions, saved, rest] = test.split(feedbackMarker)
  const feedback = saved && readFeedback(saved)
  if (!questions || rest !== undefined || (saved !== undefined && !feedback)) return fallback
  const quiz: Question[] = []
  for (const pair of questions.split('\n\n')) {
    const match = pair.match(/^([123])\. (.+)\n   - 参考思路：(.+)$/)
    if (!match || Number(match[1]) !== quiz.length + 1) return fallback
    quiz.push({ question: match[2]!, answer: match[3]! })
  }
  if (quiz.length !== 3) return fallback
  const body = article.replace(/^# .+\n\n#每日认知\/[^\n]+\n\n核心概念：[^\n]+\n\n/, '')
  return { memo, day, title, domain, concept, body, quiz, feedback: feedback || undefined }
}

export function withReflection(reading: Reading, reflection: Reflection): string {
  if (reading.quiz.length !== 3 || reflection.answers.length !== 3 || !RATINGS.includes(reflection.rating)) {
    throw new Error('自测内容已变化，请查看原笔记')
  }
  const base = reading.memo.content.split(feedbackMarker)[0]!
  return base + feedbackMarker + '阅读感受：' + reflection.rating + '\n\n' +
    reflection.answers.map((text, i) => '> ' + (i + 1) + '. ' + text.trim().replace(/\r?\n/g, '\n> ')).join('\n\n')
}

export function readings(memos: readonly Memo[]): Reading[] {
  return memos.map(readingOf).filter((r): r is Reading => !!r).sort((a, b) => b.day.localeCompare(a.day))
}

export function recentReadings(all: readonly Reading[], today: string) {
  const start = new Date(today + 'T12:00:00')
  start.setDate(start.getDate() - 6)
  const since = dayOf(start)
  return all.filter(r => r.day >= since && r.day <= today)
}
