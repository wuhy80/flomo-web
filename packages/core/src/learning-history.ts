import type { Lesson } from './learning.ts'

export interface TopicRecord {
  date: string
  domain: string
  title: string
  concept: string
  aliases: string[]
  fragments: string[]
}

function normalize(text: string) {
  return text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
}

function bodyOf(lesson: Lesson) {
  return normalize(lesson.sections.map(s => s.body).join(''))
}

/** Sample across the whole article, not just the opening or citations. Keep
 * small, independent records even after the dated inbox file is moved. */
export function topicRecord(lesson: Lesson): TopicRecord {
  const { date, domain, title, concept, aliases } = lesson
  const text = bodyOf(lesson)
  const step = Math.max(6, Math.ceil(text.length / 100))
  const fragments = new Set<string>()
  for (let i = 0; i + 6 <= text.length; i += step) fragments.add(text.slice(i, i + 6))
  return { date, domain, title, concept, aliases, fragments: [...fragments] }
}

/** Exact topic/alias matching plus near-copy detection. Semantic paraphrases
 * without names in common still require the editor's pre-publication review. */
export function repeatedTopic(lesson: Lesson, history: readonly TopicRecord[]) {
  const title = normalize(lesson.title)
  const names = new Set([lesson.concept, ...lesson.aliases].map(normalize).filter(Boolean))
  const body = bodyOf(lesson)
  for (const record of history) {
    if (record.date === lesson.date) return { record, reason: '当天已有文章' }
    if (title === normalize(record.title)) return { record, reason: '标题重复' }
    if ([record.concept, ...record.aliases].some(s => names.has(normalize(s)))) {
      return { record, reason: '概念或别名重复' }
    }
    const n = record.fragments.length
    if (n >= 10 && record.fragments.filter(s => body.includes(s)).length >= n * 0.55) {
      return { record, reason: '正文与往期高度相似' }
    }
  }
  return undefined
}
