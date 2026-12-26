import { codeFence, findAddress, isInsideFence, readOutline } from '@flomo/core'
import type { NodeAddress } from '@flomo/core'
import { flipTaskLine } from './format-tools.ts'
import type { KeyEdit } from './format-tools.ts'
import { outlineLines, outlinePreview } from './outline-display.ts'
import { diaryTagOf } from './views.ts'

/** Keep headings and cross-day references in the same coordinate system as the textarea. */
export function markdownIndex(value: string, target?: NodeAddress) {
  const { rows, before } = readOutline(value, target && '#' + diaryTagOf(target.day))
  const lines = outlineLines(rows, before.length)
  const starts = [0]
  for (let at = value.indexOf('\n'); at >= 0; at = value.indexOf('\n', at + 1)) starts.push(at + 1)
  const headings = rows.flatMap((row, index) => row.kind === 'heading'
    ? [{ level: row.level, title: outlinePreview(row).label, start: starts[lines[index]!]! }] : [])
  const index = target ? findAddress(rows, target) : -1
  return { headings, location: index < 0 ? undefined : starts[lines[index]!] }
}

export function markdownBlock(value: string, caret: number, level: number): KeyEdit | null {
  if (!Number.isInteger(level) || level < 0 || level > 6 || isInsideFence(value, caret)) return null
  const start = caret ? value.lastIndexOf('\n', caret - 1) + 1 : 0
  const stop = value.indexOf('\n', start)
  const line = value.slice(start, stop < 0 ? value.length : stop)
  if (codeFence(line)) return null
  const old = /^(?: {0,3}#{1,6}[ \t]+|> ?)/.exec(line)?.[0] ?? ''
  const prefix = level === 0 ? '> ' : '#'.repeat(level) + ' '
  const next = old.trim() === prefix.trim() ? '' : prefix
  return {
    value: value.slice(0, start) + next + value.slice(start + old.length),
    caret: Math.max(start, caret - old.length) + next.length,
  }
}

export function markdownTask(value: string, line: number) {
  const lines = value.split('\n')
  if (lines[line] === undefined) return null
  const next = flipTaskLine(lines[line])
  if (!next) return null
  lines[line] = next
  return lines.join('\n')
}
