import { dayOf, hasTag, insideInlineSpan, isInsideFence, matchesLinkTarget, memoHeadings, needsIndex, wikiParagraphs, outlineText, parseLinks, proseText, suggestTags, tokenizeInline } from '@flomo/core'
import type { Memo, TagStat } from '@flomo/core'

export function wikiFragment(value: string, caret: number) {
  const start = value.lastIndexOf('[[', caret - 2)
  if (start < 0 || start + 2 > caret) return null
  const query = value.slice(start + 2, caret)
  if (/[\[\]\n]/.test(query) || isInsideFence(value, caret) || insideInlineSpan(value, start)) return null
  const before = value.slice(value.lastIndexOf('\n', start) + 1, start)
  if (before.endsWith('\\') || (before.includes('`') &&
    tokenizeInline(before).some(token => token.type === 'text' && !token.raw && token.value.includes('`')))) return null
  return { kind: '[[' as const, start, query }
}

export function insertWiki(value: string, from: number, to: number, text: string) {
  // An already paired closing bracket must not appear twice.
  const alias = /^[^|\[\]\n]*(\|[^\[\]\n]+\]\])/.exec(value.slice(to))
  if (alias && text.endsWith(']]') && !text.includes('|')) {
    const next = text.slice(0, -2) + alias[1]!
    return { value: value.slice(0, from) + next + value.slice(to + alias[0].length), caret: from + next.length }
  }
  const rest = value.slice(to).replace(/^(?:[^\[\]\n]*\]\]|\])/, '')
  return { value: value.slice(0, from) + text + rest, caret: from + text.length }
}

interface Source {
  content: string
  lower: string
  label: string
  wiki?: { topics: string[]; lines: string[] }
}
const sources = new WeakMap<Memo, Source>()
function source(memo: Memo): Source {
  const cached = sources.get(memo)
  if (cached?.content === memo.content) return cached
  const plain = outlineText(memo.content)
  const entry = { content: memo.content, lower: plain.toLocaleLowerCase(), label: plain.slice(0, 40).split('\n', 1)[0] || '（空）' }
  sources.set(memo, entry)
  return entry
}

export function suggestMemos(query: string, memos: readonly Memo[], excludeId?: string) {
  const needle = query.toLocaleLowerCase()
  const options = []
  for (const memo of memos) {
    if (memo.id === excludeId) continue
    const entry = source(memo)
    if (!entry.lower.includes(needle)) continue
    options.push({ text: '@[' + memo.id + ']', label: entry.label, detail: dayOf(memo.createdAt).slice(5) })
    if (options.length === 8) break
  }
  return options
}

function wikiSource(memo: Memo) {
  const cached = source(memo)
  if (cached.wiki) return cached.wiki
  const lines = proseText(outlineText(memo.content)).split('\n').flatMap((line) =>
    line.split(/\[\[[^\]]+\]\]|@\[[^\]]+\]|!?\[[^\]]*\]\([^)]+\)|`[^`]+`|https?:\/\/\S+|#\S+|[*~=_]+|[，。！？；：]/gu)
      .map((part) => part.trim()).filter(Boolean))
  cached.wiki = { topics: parseLinks(memo.content), lines }
  return cached.wiki
}

/** A wikilink targets a topic in flomo. Keep the suggested text searchable
 * as written, and leave direct id-based references to the @ menu. */
export function suggestWiki(query: string, tags: readonly TagStat[], memos: readonly Memo[], excludeId?: string) {
  const needle = query.trim().toLocaleLowerCase()
  const options = new Map<string, { text: string; label: string; detail: string }>()
  const add = (label: string, detail: string, text = '[[' + label + ']]') => {
    const key = label.toLocaleLowerCase()
    if (!key || options.size >= 8 || options.has(key) || !key.includes(needle) || /[\[\]\n]/.test(label)) return
    options.set(key, { text, label, detail })
  }
  if (query.includes('|')) return []
  const hash = query.indexOf('#')
  if (hash > 0) {
    const topic = query.slice(0, hash).trim()
    for (const memo of memos) {
      if (options.size >= 8) break
      if (memo.id === excludeId) continue
      if (query.slice(hash + 1).startsWith('^')) {
        if (!memo.content.includes('^') || !matchesLinkTarget(memo, topic)) continue
        for (const part of wikiParagraphs(memo.content)) {
          if (part.id) {
            const target = topic + '#^' + part.id
            const excerpt = part.text.slice(0, 32).replace(/[|\r\n]/g, ' ').replace(/\]\]/g, ']')
            add(target, excerpt, '[[' + target + (excerpt ? '|' + excerpt : '') + ']]')
          }
        }
        continue
      }
      // Avoid parsing unrelated notes before the worker has warmed the index.
      // Once indexed, an empty heading list is enough to skip the entire note.
      const headings = needsIndex(memo) ? undefined : memoHeadings(memo)
      if (headings ? !headings.length : !/^ {0,3}#{1,6}\s/m.test(memo.content)) continue
      if (!matchesLinkTarget(memo, topic)) continue
      for (const title of headings ?? memoHeadings(memo)) add(topic + '#' + title, '标题')
    }
    return [...options.values()]
  }
  for (const { tag, count } of suggestTags(needle, tags, 3)) add(tag, '#' + count)
  for (const memo of memos) {
    if (options.size >= 8) break
    if (memo.id === excludeId || needle && !source(memo).lower.includes(needle)) continue
    const { topics, lines } = wikiSource(memo)
    for (const topic of topics) if (!topic.startsWith('memo:')) add(topic, '双链')
    const line = lines.find((text) => text.toLocaleLowerCase().includes(needle))
    if (!line) continue
    const label = line.length > 32 ? query.trim() : line
    add(label, dayOf(memo.createdAt).slice(5))
  }
  const rank = (s: string) => !needle ? 0 : s.toLocaleLowerCase() === needle ? 0
    : s.toLocaleLowerCase().startsWith(needle) ? 1 : 2
  return [...options.values()].sort((a, b) => rank(a.label) - rank(b.label))
}

/** Never let a plain Enter create a second memo. Offer a separate explicit
 * action only when no other memo resolves the typed topic. */
export function wikiOptions(query: string, tags: readonly TagStat[], memos: readonly Memo[], allowCreate: boolean, excludeId?: string) {
  const options = suggestWiki(query, tags, memos, excludeId)
  const topic = query.trim()
  if (!allowCreate || !topic || topic.length > 120 || /[\[\]\r\n|#]/.test(topic) || /^memo:/i.test(topic)) return options
  const lower = topic.toLocaleLowerCase()
  if (memos.some(m => m.id !== excludeId && (hasTag(m, topic) ||
      (source(m).lower.includes(lower) && matchesLinkTarget(m, topic))))) return options
  const text = '[[' + topic + ']]'
  return [
    { text, label: topic, detail: '仅插入双链' },
    { text, label: topic, detail: '新建笔记并链接', create: topic },
    ...options.filter(o => o.label.toLocaleLowerCase() !== lower).slice(0, 6),
  ]
}
