import { markupOf, tokenizeInline, type InlineToken } from '@flomo/core'
import type { KeyEdit } from './format-tools.ts'

type Run = { type: InlineToken['type']; from: number; to: number; open: string; close: string; url?: string }
const styles = new Set<InlineToken['type']>(['strong', 'em', 'strike', 'mark', 'underline', 'sup', 'sub'])

/** Delimiters use the source spelling, including _italic_ and escapes. Code,
 * links, images and other references are single opaque units, even if their
 * displayed label looks like markup. Positions are textarea UTF-16 offsets. */
export function inlineRuns(line: string, offset = 0) {
  const runs: Run[] = []
  function walk(tokens: InlineToken[], base: number) {
    for (const token of tokens) {
      const { type, value, url } = token
      const size = (markupOf(token) ?? value).length
      const to = base + size
      if (styles.has(type)) {
        const lead = type === 'underline' ? 3 : (size - value.length) / 2
        const start = base + lead
        runs.push({ type, from: base, to, open: line.slice(base - offset, start - offset),
          close: line.slice(start - offset + value.length, to - offset) })
        if (token.children) walk(token.children, start)
        else runs.push({ type: 'text', from: start, to: start + value.length, open: '', close: '' })
      } else if (!(type === 'text' && token.raw)) {
        runs.push({ type, from: base, to, open: '', close: '', url })
      }
      base = to
    }
  }
  walk(tokenizeInline(line), offset)
  return runs
}

export type Change = { from: number; to: number; text: string }

/** Apply non-overlapping edits in one transaction. Preserve both ends of the
 * selection when markers before, inside or around it disappear. */
export function applyChanges(value: string, from: number, to: number, changes: Change[]): KeyEdit | null {
  if (!changes.length) return null
  let at = 0
  let next = ''
  let start = from
  let end = to
  for (const edit of changes.sort((a, b) => a.from - b.from)) {
    if (edit.from < at) continue
    next += value.slice(at, edit.from) + edit.text
    at = edit.to
    const delta = (pos: number) => pos <= edit.from ? 0 : pos >= edit.to ? edit.text.length - (edit.to - edit.from)
      : Math.min(pos - edit.from, edit.text.length) - (pos - edit.from)
    start += delta(from)
    end += delta(to)
  }
  next += value.slice(at)
  return next === value ? null : { value: next, caret: start, selectionEnd: end }
}

/** Remove decoration only. Keep semantic content and structure (including
 * inline examples, math and the exact spelling of link destinations). */
export function removeMarkers(runs: Run[], from: number, to: number, marker?: string) {
  const changes: Change[] = []
  for (const run of runs) {
    if (!run.open || run.from >= to || run.to <= from) continue
    if (marker && !matchesMarker(run, marker)) continue
    if (run.from + run.open.length >= to || run.to - run.close.length <= from) continue
    changes.push({ from: run.from, to: run.from + run.open.length, text: '' },
      { from: run.to - run.close.length, to: run.to, text: '' })
  }
  return changes
}

function matchesMarker(run: Run, marker: string) {
  return run.open === marker || (marker === '*' && run.open === '_')
}

/** Toggling a word inside a mark removes the entire surrounding pair. Other
 * styles nest around the selected text only. Crossing just one edge expands
 * the range to avoid orphaning a delimiter. */
export function styleRange(line: string, from: number, to: number, marker: string) {
  while (from < to && /\s/.test(line[from]!)) from++
  while (to > from && /\s/.test(line[to - 1]!)) to--
  if (from >= to) return null
  const runs = inlineRuns(line)
  for (const run of runs) {
    if (run.type === 'text' || run.from >= to || run.to <= from) continue
    if (run.from <= from && run.to >= to) {
      if (matchesMarker(run, marker)) return { from: run.from, to: run.to, wrapped: run }
      if (run.open) {
        from = Math.max(from, run.from + run.open.length)
        to = Math.min(to, run.to - run.close.length)
        if (from >= to) return null
      } else {
        from = run.from
        to = run.to
      }
    } else {
      from = Math.min(from, run.from)
      to = Math.max(to, run.to)
    }
  }
  // Widening a selection to surrounding marks can include already decorated
  // words. Remove just the duplicate style before adding one new outer pair.
  const changes = removeMarkers(runs, from, to, marker)
  const edit = applyChanges(line, from, to, changes)
  const text = edit ? edit.value.slice(edit.caret, edit.selectionEnd) : line.slice(from, to)
  return { from, to, text }
}
