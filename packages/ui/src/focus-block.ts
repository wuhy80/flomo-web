/**
 * Which rows form the block the caret is in, for focus mode.
 *
 * The live editor's rows are not quite source lines: a fenced block or a quote
 * is one row holding several lines, while a list item and its continuation
 * lines are separate rows — and a continuation line carries no indent of its
 * own (see `liveRows`). So a block is found by reading the sources, not by
 * trusting `indent` to mean nesting.
 *
 * @module @flomo/ui/focus-block
 */

import type { LiveRow } from './markdown-live.ts'

const HEADING = /^ {0,3}(#{1,6})\s/
const ITEM = /^\s*(?:[-+*]|\d+[.)])\s/
const FENCE = /^\s*(```|~~~)/
const QUOTE = /^\s*>/
const TABLE = /^\s*\|/

/** True where a line opens a block of its own kind that a paragraph must stop at. */
const OPENER = (source: string) => HEADING.test(source) || ITEM.test(source) || FENCE.test(source) || QUOTE.test(source) || TABLE.test(source)

/**
 * The rows of the block containing row `index`: the caret's paragraph.
 *
 * A paragraph runs until a blank row or one that opens another kind of block.
 * A list item takes its continuation lines — the indented lines under it, up
 * to the next item, a blank, or a dedent. A heading takes the section beneath
 * it, down to the next heading of the same or higher level, so that "finish
 * this section" is one unit. A multi-line row — a fence, a quote — is already
 * whole.
 * @param rows - the editor's rows, as `liveRows` builds them.
 * @param index - the row the caret is on.
 * @returns the row indices belonging to the block, including `index`.
 */
export function focusBlock(rows: readonly LiveRow[], index: number): number[] {
  const row = rows[index]
  if (!row) return []

  const heading = HEADING.exec(row.source)?.[1]?.length
  if (heading) {
    const out: number[] = []
    for (let i = index; i < rows.length; i++) {
      if (i > index) {
        const level = HEADING.exec(rows[i]!.source)?.[1]?.length
        if (level !== undefined && level <= heading) break
      }
      out.push(i)
    }
    return out
  }

  // Fences and quotes are one row whatever their source holds; a line inside
  // one is the caret's row already.
  if (FENCE.test(row.source) || QUOTE.test(row.source)) return [index]

  // A list item, or a line under one: find the item that owns this line, then
  // take it and everything indented no less than the caret's line beneath it.
  const caretIndent = /^\s*/.exec(row.source)![0].length
  const item = ITEM.test(row.source) ? index : owningItem(rows, index)
  if (item >= 0) {
    const itemIndent = /^\s*/.exec(rows[item]!.source)![0].length
    const out: number[] = []
    for (let i = item + 1; i < rows.length; i++) {
      const source = rows[i]!.source
      const indent = /^\s*/.exec(source)![0].length
      // The item ends at a blank, at a line back on its own level — the next
      // item, or the paragraph after the list — or at a block of another kind.
      // An item nested deeper belongs to it: the task and its sub-tasks are
      // one thing to write.
      if (!source.trim() || indent <= itemIndent || (OPENER(source) && !ITEM.test(source))) break
      if (indent < caretIndent) break
      out.push(i)
    }
    return [item, ...out]
  }

  // An ordinary paragraph: blank rows and openers bound it on both sides.
  const out = [index]
  if (!row.source.trim() || OPENER(row.source)) return out
  for (let i = index - 1; i >= 0 && bounded(rows[i]!); i--) out.unshift(i)
  for (let i = index + 1; i < rows.length && bounded(rows[i]!); i++) out.push(i)
  return out
}

/** A row a paragraph may run through: text, not blank, opening nothing. */
function bounded(row: LiveRow): boolean {
  return row.source.trim() !== '' && !OPENER(row.source)
}

/** The nearest list item above `index` whose indented body still covers it. */
function owningItem(rows: readonly LiveRow[], index: number): number {
  const indent = /^\s*/.exec(rows[index]!.source)![0].length
  if (indent === 0) return -1
  for (let i = index - 1; i >= 0; i--) {
    const source = rows[i]!.source
    if (!source.trim()) continue
    if (!ITEM.test(source)) {
      // Something else in the way — a fence, a heading — ends the search.
      if (OPENER(source) || /^\s*/.exec(source)![0].length < indent) return -1
      continue
    }
    return /^\s*/.exec(source)![0].length < indent ? i : -1
  }
  return -1
}
