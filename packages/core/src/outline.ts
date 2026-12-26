import { isInsideFence, listContinuation, outlineBlockAt, parseListLine } from './blocks.ts'
import { tokenizeInline } from './inline.ts'
import { readNodeRef } from './node-reference.ts'

/** Rows keep the original Markdown spelling. IDs only live for an editing session. */
export interface OutlineRow {
  annotation?: { color: string; note: string }
  id: number
  kind: 'list' | 'text' | 'heading' | 'block'
  indent: string
  lead: string
  text: string
  tail: string
  level: number
  task: boolean | null
  blanks: string[]
}

export interface OutlineDocument {
  before: string[]
  after: string[]
  rows: OutlineRow[]
}

export function outlineItem(id: number, text = '', indent = ''): OutlineRow {
  return { id, text, indent, kind: 'list', lead: '- ', tail: '', task: null, level: 0, blanks: [] }
}

/** Isolate a standalone diary tag at either edge, so structural edits never move it. */
export function readOutline(value: string, diaryTag?: string): OutlineDocument {
  const lines = value === '' ? [] : value.split('\n')
  const before: string[] = []
  const after: string[] = []
  const rows: OutlineRow[] = []
  let start = 0
  while (start < lines.length && !lines[start]!.trim()) before.push(lines[start++]!)
  if (diaryTag && lines[start]?.trim() === diaryTag) {
    before.push(lines[start++]!)
  } else if (diaryTag) {
    let last = lines.length - 1
    while (last >= start && !lines[last]!.trim()) last--
    if (lines[last]?.trim() === diaryTag && !isInsideFence(value, value.length)) after.push(...lines.splice(last))
  }
  for (let i = start; i < lines.length; i++) {
    const line = lines[i]!
    if (!line.trim()) {
      const gap = rows.at(-1)?.blanks ?? before
      gap.push(line)
      continue
    }
    const row = outlineItem(rows.length + 1, line)
    row.lead = ''
    const block = outlineBlockAt(lines, i)
    const item = parseListLine(line)
    if (block?.type === 'block') {
      row.kind = 'block'
      row.text = lines.slice(i, block.end).join('\n')
      i = block.end - 1
    } else if (block?.type === 'heading') {
      row.kind = 'heading'
      row.level = block.level
      row.text = block.title
      row.lead = line.slice(0, block.offset)
      row.tail = line.slice(block.offset + row.text.length)
    } else if (item) {
      row.indent = item.indent
      row.lead = line.slice(item.indent.length, line.length - item.text.length)
      row.task = item.task
      const body = listContinuation(lines, i, item.indent, item.text)
      row.text = body.text
      // Keep metadata on the same physical line, outside the editable title
      // and any task origin. Unknown spellings stay literal user text.
      const annotation = /(?:^| )<!--flomo-node:(mint|gold|blue|rose|none):([^<>\s]*)-->$/.exec(row.text)
      if (annotation) {
        try {
          const note = decodeURIComponent(annotation[2]!)
          if (annotationText({ color: annotation[1]!, note }).trimStart() === annotation[0].trimStart()) {
            if (annotation.index === 0 && row.lead.endsWith(' ')) row.lead = row.lead.slice(0, -1)
            row.annotation = { color: annotation[1]!, note }
            row.text = row.text.slice(0, -annotation[0].length)
          }
        } catch { /* Preserve malformed markup. */ }
      }
      // A carried task's origin is a clickable date, separate from the editable label.
      if (item.task !== null && row.text.endsWith(']')) {
        const last = tokenizeInline(row.text).at(-1)
        if (last?.type === 'memoref' && readNodeRef(last.value) && row.text.endsWith(' @[' + last.value + ']')) {
          row.tail = ' @[' + last.value + ']'
          row.text = row.text.slice(0, -row.tail.length)
        }
      }
      i = body.last
    } else row.kind = 'text'
    rows.push(row)
  }
  return { before, after, rows }
}

function annotationText({ color, note }: NonNullable<OutlineRow['annotation']>) {
  const text = note.replace(/[\uD800-\uDFFF]/gu, '\ufffd')
  return ` <!--flomo-node:${color}:${encodeURIComponent(text).replaceAll('-', '%2D')}-->`
}

/** A readable projection for search and comparison. Restore from the original source. */
export function outlineText(source: string, showColor = false): string {
  if (!source.includes('<!--flomo-node:')) return source
  const doc = readOutline(source)
  const labels: Record<string, string> = { mint: '绿色', gold: '黄色', blue: '蓝色', rose: '粉色' }
  for (const row of doc.rows) {
    if (!row.annotation) continue
    const { color, note } = row.annotation
    if (showColor && labels[color]) row.tail += ' 〔' + labels[color] + '〕'
    if (note) row.tail += '\n' + row.indent + '  ' + note.replaceAll('\n', '\n' + row.indent + '  ')
    delete row.annotation
  }
  return writeOutline(doc)
}

export function writeOutline(doc: OutlineDocument): string {
  const lines = [...doc.before]
  for (const row of doc.rows) {
    const body = row.kind === 'list' ? row.text.replaceAll('\n', '  \n' + row.indent + '  ') : row.text
    const space = body && row.task !== null && row.lead.endsWith(']') ? ' ' : ''
    const annotation = row.annotation ? annotationText(row.annotation) : ''
    lines.push(row.indent + row.lead + space + body + row.tail + annotation, ...row.blanks)
  }
  return [...lines, ...doc.after].join('\n')
}

export interface OutlinePosition {
  parent: number
  depth: number
  end: number
  tasks: number
  done: number
}

/** Index by row offset. Each branch occupies [offset, end) including hidden descendants. */
export function outlineIndex(rows: readonly OutlineRow[]): OutlinePosition[] {
  const result: OutlinePosition[] = []
  const stack: number[] = []
  rows.forEach((row, i) => {
    while (stack.length) {
      const top = stack.at(-1)!
      const ancestor = rows[top]!
      if (ancestor.kind === 'heading' && (row.kind !== 'heading' || ancestor.level < row.level)) break
      if (ancestor.kind === 'list' && row.kind === 'list' && ancestor.indent.length < row.indent.length) break
      result[top]!.end = i
      stack.pop()
    }
    result.push({
      parent: stack.at(-1) ?? -1, depth: stack.length, end: rows.length,
      tasks: Number(row.task !== null), done: Number(row.task === true),
    })
    if (row.kind === 'list' || row.kind === 'heading') stack.push(i)
    else result[i]!.end = i + 1
  })
  for (let i = rows.length - 1; i >= 0; i--) {
    const current = result[i]!
    const parent = result[current.parent]
    if (parent) {
      parent.tasks += current.tasks
      parent.done += current.done
    }
  }
  return result
}

function asList(row: OutlineRow): OutlineRow {
  return row.kind === 'text' ? { ...row, kind: 'list', lead: '- ' } : row
}

export function toggleOutlineTask(row: OutlineRow, check = false): OutlineRow {
  if (row.kind !== 'list' && row.kind !== 'text') return row
  const item = asList(row)
  if (item.task === null) return { ...item, task: false, lead: item.lead + '[ ] ' }
  if (!check) return { ...item, task: null, lead: item.lead.slice(0, item.lead.indexOf('[')) }
  return { ...item, task: !item.task, lead: item.lead.replace(/\[[xX ]\]/, item.task ? '[ ]' : '[x]') }
}

function numberOf(row: OutlineRow) {
  return row.kind === 'list' ? /^(\d+)([.)])/.exec(row.lead) : null
}

function numbered(row: OutlineRow, n: number) {
  return { ...row, lead: row.lead.replace(/^\d+/, String(n)) }
}

/** Only shift a continuous run. A gap, different marker or manual restart ends it. */
function shiftFollowing(rows: OutlineRow[], index: OutlinePosition[], at: number, delta: -1 | 1) {
  const number = numberOf(rows[at]!)
  if (!number) return
  let expected = Number(number[1]) + (delta === -1 ? 1 : 0)
  for (let i = index[at]!.end; i < rows.length && index[i]!.parent === index[at]!.parent; i = index[i]!.end) {
    const marker = numberOf(rows[i]!)
    if (rows[i - 1]!.blanks.length || !marker || marker[2] !== number[2] ||
        Number(marker[1]) !== expected || expected + delta > 999999999) break
    rows[i] = numbered(rows[i]!, expected + delta)
    expected++
  }
}

export function removeEmptyItem(rows: readonly OutlineRow[], at: number): OutlineRow[] {
  const next = rows.slice()
  const index = outlineIndex(rows)
  if (rows[at]?.text !== '' || index[at]!.end !== at + 1) return next
  shiftFollowing(next, index, at, -1)
  next.splice(at, 1)
  return next
}

export function deleteBranches(rows: readonly OutlineRow[], roots: readonly number[]) {
  const next = rows.slice()
  for (const i of [...roots].reverse()) {
    const index = outlineIndex(next)
    shiftFollowing(next, index, i, -1)
    next.splice(i, index[i]!.end - i)
  }
  return next
}

export function insertSibling(rows: readonly OutlineRow[], at: number, id: number, from: number, to: number): OutlineRow[] {
  const row = rows[at]!
  const next = rows.slice()
  const end = outlineIndex(rows)[at]!.end
  const sibling = outlineItem(id, row.text.slice(to), row.indent)
  if (row.kind === 'list') {
    sibling.lead = row.lead.replace(/\[[xX]\]/, '[ ]')
    sibling.task = row.task === null ? null : false
  } else if (row.kind === 'heading') {
    sibling.kind = 'heading'
    sibling.lead = row.lead
    sibling.level = row.level
  }
  next[at] = { ...row, text: row.text.slice(0, from) }
  next.splice(end, 0, sibling)
  const number = numberOf(row)
  if (number && Number(number[1]) < 999999999) {
    next[end] = numbered(sibling, Number(number[1]) + 1)
    if (!rows[end - 1]!.blanks.length) shiftFollowing(next, outlineIndex(next), end, 1)
  }
  return next
}

export type OutlineMove = 'before' | 'after' | 'inside'

/** Shared by drag, keyboard and touch. Reject cycles and accidental reparenting. */
export function moveBranch(
  rows: readonly OutlineRow[], source: number, target: number, where: OutlineMove,
): OutlineRow[] | null {
  const index = outlineIndex(rows)
  const src = rows[source]
  const dst = rows[target]
  if (!src || !dst || (target >= source && target < index[source]!.end)) return null
  const parent = where === 'inside' ? target : index[target]!.parent
  const owner = rows[parent]
  if (owner?.kind === 'block') return null
  const end = index[source]!.end
  const next = rows.slice()
  let insert = where === 'before' ? target : index[target]!.end
  if (where === 'inside' && owner?.kind === 'text') next[parent] = asList(owner)
  shiftFollowing(next, index, source, -1)
  const branch = next.splice(source, end - source)
  if (insert >= end) insert -= branch.length
  if (src.kind === 'heading') {
    if (dst.kind !== 'heading') return null
    const delta = dst.level + Number(where === 'inside') - src.level
    for (const [i, current] of branch.entries()) {
      if (current.kind !== 'heading') continue
      const level = current.level + delta
      if (level < 1 || level > 6) return null
      branch[i] = { ...current, level, lead: current.lead.replace(/#+/, '#'.repeat(level)) }
    }
  } else {
    const nested = owner && owner.kind !== 'heading'
    if (nested && src.kind === 'block') return null
    const indent = where === 'inside' ? (nested ? dst.indent + '  ' : '') : dst.indent
    if (nested) branch[0] = asList(src)
    for (const [i, current] of branch.entries()) {
      if (current.kind !== 'list') continue
      branch[i] = { ...current, indent: indent + current.indent.slice(src.indent.length) }
    }
  }
  next.splice(insert, 0, ...branch)
  const updated = outlineIndex(next)
  const parents = new Map(rows.map((row, i) => [row.id, rows[index[i]!.parent]?.id]))
  parents.set(src.id, owner?.id)
  if (next.some((row, i) => parents.get(row.id) !== next[updated[i]!.parent]?.id)) return null
  const n = numberOf(src)
  if (n) {
    let prev = insert - 1
    while (prev >= 0 && updated[prev]!.depth > updated[insert]!.depth) prev = updated[prev]!.parent
    const preceding = prev >= 0 && updated[prev]!.parent === updated[insert]!.parent ? numberOf(next[prev]!) : null
    const following = where === 'before' ? numberOf(next[insert + branch.length]!) : null
    const first = following?.[2] === n[2] ? Number(following![1])
      : preceding?.[2] === n[2] && !next[insert - 1]!.blanks.length ? Number(preceding![1]) + 1 : 1
    if (first <= 999999999) {
      next[insert] = numbered(next[insert]!, first)
      shiftFollowing(next, updated, insert, 1)
    }
  }
  return next
}
