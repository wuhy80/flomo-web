import {
  headingLabel, markdownLines, matchesLinkTarget, parseLinks, parseTags, protectedInlineSpans,
  resolveLinkTarget, wikiAnchor, wikiDestination, wikiExcerpt, type Memo,
} from '@flomo/core'

export interface Edit {
  start: number
  end: number
  line: number
  text: string
}

export interface Change {
  memo: Memo
  edits: Edit[]
  content: string
}

export interface Mention extends Edit { memo: Memo }
export interface Issue { memo: Memo; target: string; reason: string }
export type Guard = (memo: Memo) => boolean
export interface Rename {
  title: Change
  references: Change[]
  skipped: Issue[]
}

const lower = (s: string) => s.toLocaleLowerCase()
const same = (a: string, b: string) => lower(a) === lower(b)
const valid = (name: string) => !!name && !/[\r\n#\[\]|<>\\\x00-\x1f]|^memo:/i.test(name) && headingLabel(name) === name

/** Preserve leading blank lines, heading/list/task syntax, closing hashes and
 * an outer emphasis mark. Never flatten a mixed-format or generated title. */
export function titleRange(memo: Memo) {
  let line = 0
  for (const part of markdownLines(memo.content)) {
    line++
    if (!part.line.trim()) continue
    if (part.literal || part.table || /^(?: {4}|\t|\s*[>]| *---\s*$)/.test(part.line)) return
    const raw = part.line.trimStart()
    const heading = /^#{1,6}[ \t]+/.test(raw)
    const text = raw.replace(/^(?:#{1,6}|[-*+]|\d{1,9}[.)])[ \t]+(?:\[[xX ]\][ \t]+)?/, '')
    const body = (heading ? text.replace(/[ \t]+#+\s*$/, '') : text).trim()
    const name = headingLabel(body)
    if (!valid(name) || wikiAnchor(body) || name.length > 192) return
    const offset = body.indexOf(name)
    const left = body.slice(0, offset)
    const right = body.slice(offset + name.length)
    if (offset < 0 || !(left === right && ['', '*', '**', '***', '_', '~~', '=='].includes(left) ||
      left === '<u>' && right === '</u>')) return
    const start = part.offset + part.line.length - text.length + text.indexOf(body) + offset
    return { name, heading, start, end: start + name.length, line }
  }
  return undefined
}

/** Offsets always address the original Markdown, including CRLF. The same
 * lexer as the editor decides whether [[...]] is literal or a real link. */
function* proseLines(memo: Memo) {
  let number = 0
  for (const { line, offset, literal } of markdownLines(memo.content)) {
    number++
    if (literal || /^(?: {4}|\t)(?!\s*(?:[-*+]|\d+[.)])\s)/.test(line)) continue
    yield { line, offset, number, spans: protectedInlineSpans(line) }
  }
}

export function* mentions(note: Memo, memos: readonly Memo[]): Generator<Mention> {
  const title = titleRange(note)?.name
  if (!title || /[#\[\]|\s]/.test(note.id)) return
  const query = new RegExp(title.replace(/[.*+?^$()|[\]\\]/g, '\\$&'), 'giu')
  const hasTitle = new RegExp(query.source, 'iu')
  for (const memo of memos) {
    if (memo.id === note.id || !hasTitle.test(memo.content)) continue
    for (const { line, number, offset, spans } of proseLines(memo)) {
      if (/^\s*#{1,6}\s/.test(line)) continue
      // In addition to recognized inline spans, avoid non-web Markdown URLs,
      // tags, HTML attributes, escaped delimiters and paragraph identifiers.
      for (const mark of line.matchAll(/#[^\s#\x60]+|!?\[[^\]\n]*\]\([^)\n]*\)|<[^>\n]+>|\s\^[\w-]+\s*$/g)) {
        spans.push([mark.index!, mark.index! + mark[0].length])
      }
      spans.sort((a, b) => a[0] - b[0])
      let cursor = 0
      for (const match of line.matchAll(query)) {
        const start = match.index!
        const end = start + match[0].length
        while (spans[cursor] && spans[cursor]![1] <= start) cursor++
        const left = line[start - 1] ?? ''
        const right = line[end] ?? ''
        if (spans[cursor] && spans[cursor]![0] < end || /[!\\\[]/.test(left) || right === ']' ||
            /\w/.test(left) && /^\w/.test(title) || /\w/.test(right) && /\w$/.test(title)) continue
        yield { memo, line: number, start: start + offset, end: end + offset,
          text: '[[memo:' + note.id + '|' + match[0] + ']]' }
      }
    }
  }
}

export function change(memo: Memo, edits: Edit[]): Change {
  let content = ''
  let cursor = 0
  for (const edit of edits) {
    content += memo.content.slice(cursor, edit.start) + edit.text
    cursor = edit.end
  }
  return { memo, edits, content: content + memo.content.slice(cursor) }
}

// Resolve a repeated target just once per scan. Source exclusion still applies
// per occurrence. Exact id links don't need a whole-library prose search.
function resolver(memos: readonly Memo[]) {
  const byId = new Map(memos.map(m => [m.id, m]))
  const targets = new Map<string, Memo[]>()
  return (source: Memo, target: string) => {
    const { topic } = wikiDestination(target)
    if (topic.startsWith('memo:')) {
      const note = byId.get(topic.slice(5))
      return note && note.id !== source.id && matchesLinkTarget(note, target) ? [note] : []
    }
    let matches = targets.get(target)
    if (!matches) {
      matches = resolveLinkTarget(target, memos)
      if (targets.size >= 256) targets.delete(targets.keys().next().value!)
      targets.set(target, matches)
    }
    return matches.filter(m => m.id !== source.id)
  }
}

export function issueScanner(memos: readonly Memo[]) {
  const resolve = resolver(memos)
  return function* scan(memo: Memo): Generator<Issue> {
    for (const target of parseLinks(memo.content)) {
      const matches = resolve(memo, target)
      const { topic, heading } = wikiDestination(target)
      const reason = !matches.length
        ? heading && resolve(memo, topic).length ? '找不到标题或段落' : '找不到目标笔记'
        : matches.length > 1 ? '匹配到 ' + matches.length + ' 篇笔记'
          : heading ? wikiExcerpt(target, matches).error : undefined
      if (reason) yield { memo, target, reason }
    }
  }
}

function unique(matches: Memo[], target: string, note: Memo) {
  return matches.length === 1 && matches[0]!.id === note.id &&
    (!wikiDestination(target).heading || !wikiExcerpt(target, matches).error)
}

/** Generate a preview only. Link names are topics, not file paths: a matching
 * spelling is insufficient. Check both old and proposed resolutions. */
export function rename(note: Memo, name: string, memos: readonly Memo[], busy: Guard): Rename | { error: string } {
  const old = titleRange(note)
  if (!old) return { error: '首行包含复杂格式，无法安全重命名。' }
  if (busy(note)) return { error: '请先结束编辑、处理草稿或同步冲突，再重命名。' }
  if (!valid(name) || name !== name.trim() || name.length > 192 || name === old.name) {
    return { error: '请输入不同的纯文本标题，不能包含 #、方括号或竖线。' }
  }
  const title = change(note, [{ ...old, text: name }])
  const next = { ...note, content: title.content, tags: parseTags(title.content) }
  const checked = titleRange(next)
  if (checked?.name !== name || checked.heading !== old.heading) return { error: '新标题会改变首行格式，请换用纯文本。' }
  const newName = lower(name)
  if (memos.some(m => m.id !== note.id && lower(m.content.trimStart().slice(0, 240)).includes(newName) &&
      same(titleRange(m)?.name ?? '', name))) {
    return { error: '已经存在同名笔记，请更换标题。' }
  }
  const before = resolver(memos)
  const after = resolver(memos.map(m => m.id === note.id ? next : m))
  const skipped: Issue[] = []
  const references: Change[] = []
  for (const memo of memos) {
    if (memo.id === note.id || !memo.content.includes('[[') || !lower(memo.content).includes(lower(old.name))) continue
    const edits: Edit[] = []
    const seen = new Set<string>()
    const actual = new Set(parseLinks(memo.content))
    const protectedNote = busy(memo)
    for (const { line, number, offset, spans } of proseLines(memo)) {
      for (const [start, end] of spans) {
        const raw = line.slice(start, end)
        if (!raw.startsWith('[[') || !raw.endsWith(']]')) continue
        const target = raw.slice(2, -2).split('|', 1)[0]!.trim()
        if (!actual.has(target)) continue
        const { topic, heading } = wikiDestination(target)
        const replaceTopic = same(topic, old.name) && !topic.startsWith('memo:')
        const replaceHeading = !!(old.heading && heading && same(heading, old.name))
        if (!replaceTopic && !replaceHeading || !matchesLinkTarget(note, target)) continue
        let updated = target
        if (replaceHeading) updated = updated.slice(0, -heading!.length) + name
        if (replaceTopic) updated = name + updated.slice(topic.length)
        const reason = protectedNote ? '正在编辑、有草稿或同步未完成'
          : !unique(before(memo, target), target, note) ? '原链接无法唯一定位'
            : !unique(after(memo, updated), updated, next) ? '更新后无法唯一定位' : ''
        if (reason) {
          if (!seen.has(target)) skipped.push({ memo, target, reason })
          seen.add(target)
          continue
        }
        const at = raw.indexOf(target, 2)
        const text = raw.slice(0, at) + updated + raw.slice(at + target.length)
        edits.push({ line: number, start: offset + start, end: offset + end, text })
      }
    }
    if (edits.length) references.push(change(memo, edits))
  }
  return { title, references, skipped }
}

/** Never broaden a reviewed set of writes if the library changes while the
 * dialog is open. This also catches a newly ambiguous topic. */
export function reviewedChanges(reviewed: readonly Change[], fresh: readonly Change[]) {
  const byId = new Map(fresh.map(c => [c.memo.id, c]))
  return reviewed.filter(({ memo, content }) => {
    const found = byId.get(memo.id)
    return found?.memo.updatedAt === memo.updatedAt && found.memo.content === memo.content && found.content === content
  })
}
