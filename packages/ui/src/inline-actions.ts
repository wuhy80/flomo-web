import { markdownLines, tokenizeInline } from '@flomo/core'
import { inlineRuns } from './inline-edit.ts'
import type { KeyEdit } from './format-tools.ts'

/** Only manipulate text on a single prose line. In particular, a | inside
 * an edited URL must never create an extra column in a Markdown table. */
function prose(value: string, start: number, end: number) {
  for (const { line, offset, table, literal } of markdownLines(value)) {
    if (start < offset || start > offset + line.length) continue
    if (table || literal || end > offset + line.length) return
    return inlineRuns(line, offset)
  }
  return undefined
}

export interface LinkSelection { source: string; start: number; end: number; label: string; url: string; existing: boolean }
export function selectedLink(source: string, start: number, end: number): LinkSelection | undefined {
  const runs = prose(source, start, end)
  if (!runs) return
  for (const run of runs) {
    if (run.type === 'text' || run.to <= start || run.from > end || (end > start && run.from === end)) continue
    if (run.open) {
      // Wrapping a complete decoration or its contents is safe. Cutting
      // through only one edge would leave an unmatched Markdown delimiter.
      if (start <= run.from && end >= run.to || start >= run.from + run.open.length && end <= run.to - run.close.length) continue
      return
    }
    if (run.from > start || run.to < end || (run.type !== 'mdlink' && run.type !== 'url')) return
    const text = source.slice(run.from, run.to)
    const url = run.url ?? text
    const label = run.type === 'mdlink' ? text.slice(1, -url.length - 3) : text
    return { source, start: run.from, end: run.to, label, url, existing: run.type === 'mdlink' }
  }
  return { source, start, end, label: source.slice(start, end), url: '', existing: false }
}

export function changeLink(link: LinkSelection, label: string, destination?: string): KeyEdit | null {
  const { source, start, end } = link
  const url = destination?.trim()
  if (!label.trim() || /[\r\n]/.test(label)) return null
  let text = label
  if (destination !== undefined) {
    if (!url || !/^(?:https?:\/\/|#)[^\s<>]+$/.test(url) || /[\[\]]/.test(label)) return null
    if (!url.startsWith('#')) {
      try { new URL(url) } catch { return null }
    }
    text = '[' + label + '](' + url + ')'
    const tokens = tokenizeInline(text)
    if (tokens.length !== 1 || tokens[0]?.type !== 'mdlink' || tokens[0].url !== url) return null
  }
  return { value: source.slice(0, start) + text + source.slice(end), caret: start + text.length }
}

export type Paint = Array<{ open: string; close: string }>

/** Capture only decorations. Never copy a URL, note ID or hidden source
 * through the brush. Nested marks are applied together in one undo step. */
export function copyPaint(value: string, start: number, end: number): Paint {
  const runs = prose(value, start, end) ?? []
  return runs.filter(run => run.open && run.from <= start && run.to >= end && run.to > start)
    .map(({ open, close }) => ({ open, close }))
}

export function applyPaint(value: string, start: number, end: number, paint: Paint): KeyEdit | null {
  if (start >= end || !paint.length) return null
  const runs = prose(value, start, end)
  if (!runs) return null
  const existing = new Set<string>()
  for (const run of runs) {
    if (run.type === 'text' || run.to <= start || run.from >= end) continue
    if (!run.open || run.from + run.open.length > start || run.to - run.close.length < end) return null
    existing.add(run.open)
  }
  const missing = paint.filter(style => !existing.has(style.open))
  const open = missing.map(style => style.open).join('')
  const close = missing.map(style => style.close).reverse().join('')
  if (!open || !value.slice(start, end).trim()) return null
  const text = value.slice(start, end)
  const next = value.slice(0, start) + open + text + close + value.slice(end)
  const caret = start + open.length
  const selectionEnd = caret + text.length
  const accepted = copyPaint(next, caret, selectionEnd)
  if (missing.some(m => !accepted.some(a => a.open === m.open))) return null
  return { value: next, caret, selectionEnd }
}
