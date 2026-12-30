import { dayOf, insideInlineSpan, isInsideFence, matchesLinkTarget, wikiHeadings, wikiParagraphs, outlineText, parseLinks, proseText, suggestTags, tokenizeInline } from '@flomo/core'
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

const sources = new WeakMap<Memo, { content: string; topics: string[]; lines: string[] }>()
function wikiSource(memo: Memo) {
  const cached = sources.get(memo)
  if (cached?.content === memo.content) return cached
  const lines = proseText(outlineText(memo.content)).split('\n').flatMap((line) =>
    line.split(/\[\[[^\]]+\]\]|@\[[^\]]+\]|!?\[[^\]]*\]\([^)]+\)|`[^`]+`|https?:\/\/\S+|#\S+|[*~=_]+|[，。！？；：]/gu)
      .map((part) => part.trim()).filter(Boolean))
  const entry = { content: memo.content, topics: parseLinks(memo.content), lines }
  sources.set(memo, entry)
  return entry
}

/** A wikilink targets a topic in flomo. Keep the suggested text searchable
 * as written, and leave direct id-based references to the @ menu. */
export function suggestWiki(query: string, tags: readonly TagStat[], memos: readonly Memo[]) {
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
      if (!/^ {0,3}#{1,6}\s/m.test(memo.content) || !matchesLinkTarget(memo, topic)) continue
      for (const title of wikiHeadings(memo.content)) add(topic + '#' + title, '标题')
    }
    return [...options.values()]
  }
  for (const { tag, count } of suggestTags(needle, tags, 3)) add(tag, '#' + count)
  for (const memo of memos) {
    if (options.size >= 8) break
    if (needle && !memo.content.toLocaleLowerCase().includes(needle)) continue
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
