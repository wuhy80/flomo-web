/**
 * The format toolbar's text transforms, shared by the capture box and the memo
 * editor.
 *
 * Pure logic, no JSX: they read the live textarea and hand the next value plus
 * caret to a `commit` callback, so each host keeps its own state and resize
 * story. The buttons live in {@link module:@flomo/ui/FormatTools}.
 *
 * The Enter continuation ({@linkcode continueListOnEnter}) serves the same
 * hosts from the keydown handler: a list line that gets an Enter keeps its
 * flavour on the next line, so `*`, `1.` and task boxes never have to be
 * retyped per line.
 *
 * @module @flomo/ui/format-tools
 */

import { isInsideFence, parseListLine } from '@flomo/core'

/** One list flavour the toolbar toggles. */
export type ListKind = 'ul' | 'ol' | 'task'

/** Avoid claiming Enter or Tab in the middle of an email address. */
export function followsEmailName(value: string, at: number): boolean {
  return /[a-zA-Z0-9._%+-]/.test(value[at - 1] ?? '')
}

/** The text transforms, bound to one textarea. */
export interface FormatTools {
  /** Drop a `#` at the caret; opens tag completion where one exists. */
  insertTagStart(): void
  /** Replace the selection with `text`, parking the caret `caretOffset` in. */
  insertTemplate(text: string, caretOffset: number): void
  /** Toggle a list marker of `kind` over the selected lines. */
  toggleList(kind: ListKind): void
  /** The toolbar and Tab operate on the same lines. */
  indent(outdent: boolean): void
  /** Wrap (or unwrap) the current selection with an inline format pair. */
  wrapSelection(before: string, after: string): void
}

/**
 * Bind the transforms to a textarea.
 * @param getEl - the live textarea, or null when unmounted.
 * @param commit - receives the next value and caret; the host applies them.
 * @returns the bound transforms.
 */
export function createFormatTools(
  getEl: () => HTMLTextAreaElement | null,
  commit: (next: string, caret: number, selectionEnd?: number) => void,
): FormatTools {
  return {
    indent(outdent): void {
      const el = getEl()
      if (!el) return
      const edit = indentLines(el.value, el.selectionStart, el.selectionEnd, outdent)
      if (edit) commit(edit.value, edit.caret, edit.selectionEnd)
      else el.focus()
    },
    insertTagStart(): void {
      const el = getEl()
      if (!el) return
      const caret = el.selectionStart ?? el.value.length
      commit(`${el.value.slice(0, caret)}#${el.value.slice(caret)}`, caret + 1)
    },

    insertTemplate(text: string, caretOffset: number): void {
      const el = getEl()
      if (!el) return
      const start = el.selectionStart ?? 0
      const end = el.selectionEnd ?? start
      const space = text === '@' && followsEmailName(el.value, start) ? ' ' : ''
      commit(`${el.value.slice(0, start)}${space}${text}${el.value.slice(end)}`, start + caretOffset + space.length)
    },

    toggleList(kind: ListKind): void {
      const el = getEl()
      if (!el) return
      const { value, selectionStart, selectionEnd } = el
      const { start, end, lines } = selectedLines(value, selectionStart, selectionEnd)
      const items = lines.map(parseListLine)
      const remove = lines.every((line, i) => {
        if (line.trim() === '') return lines.length > 1
        const item = items[i]
        if (!item) return false
        if (item.task !== null) return kind === 'task'
        return kind === (/\d/.test(item.marker) ? 'ol' : 'ul')
      })
      let number = 0
      const rewritten = lines.map((line, i) => {
        // A single blank line starts a list. Blank separators in a selection stay blank.
        if (lines.length > 1 && line.trim() === '') return line
        const item = items[i]
        const indent = item?.indent ?? /^\s*/.exec(line)?.[0] ?? ''
        const text = item?.text ?? line.slice(indent.length)
        if (remove) return indent + text
        let marker = '- '
        if (kind === 'ol') marker = `${++number}. `
        if (kind === 'task') marker = item?.task ? '- [x] ' : '- [ ] '
        return indent + marker + text
      }).join('\n')
      commit(value.slice(0, start) + rewritten + value.slice(end), start + rewritten.length)
    },

    wrapSelection(before: string, after: string): void {
      const el = getEl()
      if (!el) return
      const start = el.selectionStart ?? 0
      const end = el.selectionEnd ?? 0
      const current = el.value
      const selected = current.slice(start, end)
      // A single star inside **bold** would strip half the bold pair.
      // Use the supported underscore spelling for nested italics.
      if (before === '*' && after === '*' && (
        (start >= 2 && current.slice(start - 2, start) === '**' && current.startsWith('**', end)) ||
        (current[start - 1] === '_' && current[end] === '_' && !/\w/.test(current[start - 2] ?? '') &&
          !/\w/.test(current[end + 1] ?? ''))
      )) before = after = '_'
      const pre = current.slice(start - before.length, start)
      const post = current.slice(end, end + after.length)
      // Two shapes count as already-wrapped: the markers sit just outside the
      // selection, or the user selected them together with the word. Either way
      // the toggle strips them instead of stacking another pair.
      const wrappedOutside = start >= before.length && pre === before && post === after
      const wrappedInside =
        selected.length >= before.length + after.length &&
        selected.startsWith(before) &&
        selected.endsWith(after)
      if (wrappedOutside) {
        commit(
          current.slice(0, start - before.length) + selected + current.slice(end + after.length),
          start - before.length,
          end - before.length,
        )
      } else if (wrappedInside) {
        const inner = selected.slice(before.length, selected.length - after.length)
        commit(current.slice(0, start) + inner + current.slice(end), start, start + inner.length)
      } else {
        commit(
          current.slice(0, start) + before + selected + after + current.slice(end),
          start + before.length,
          end + before.length,
        )
      }
    },
  }
}

/** The next value and caret a keypress should commit. */
export interface KeyEdit {
  value: string
  caret: number
  selectionEnd?: number
}

/** Keep first-line indentation and the space that makes a final empty item a list. */
export function trimMemo(value: string): string {
  const body = value.replace(/^\s*\n/, '')
  const last = body.slice(body.lastIndexOf('\n') + 1)
  return parseListLine(last)?.text === '' ? body : body.trimEnd()
}

/** A selection ending at column zero doesn't include that next line. */
function selectedLines(value: string, from: number, to: number) {
  const start = from === 0 ? 0 : value.lastIndexOf('\n', from - 1) + 1
  const after = value.indexOf('\n', to > from ? to - 1 : to)
  const end = after === -1 ? value.length : after
  return { start, end, lines: value.slice(start, end).split('\n') }
}

/** Move a line or selected run. A single list item travels with its descendants. */
export function moveLines(value: string, from: number, to: number, direction: -1 | 1): KeyEdit | null {
  const { start, lines } = selectedLines(value, from, to)
  const rows = value.split('\n')
  const first = value.slice(0, start).split('\n').length - 1
  let after = first + lines.length
  const item = lines.length === 1 && !isInsideFence(value, from) ? parseListLine(rows[first] ?? '') : null
  const depth = item?.indent.length
  const child = (i: number) => depth !== undefined && (parseListLine(rows[i] ?? '')?.indent.length ?? -1) > depth
  while (child(after)) after++

  let neighbor = direction === -1 ? first - 1 : after
  if (direction === -1) while (child(neighbor)) neighbor--
  if (neighbor < 0 || neighbor >= rows.length) return null
  const adjacent = parseListLine(rows[neighbor] ?? '')
  if (item && depth && adjacent?.indent.length !== depth) return null
  let neighborEnd = direction === -1 ? first : neighbor + 1
  if (direction === 1) while (child(neighborEnd)) neighborEnd++

  const moving = rows.slice(first, after)
  const other = rows.slice(neighbor, neighborEnd)
  const previousWidth = other.join('\n').length + 1
  let markerDelta = 0
  if (item && adjacent && item.marker.slice(-1) === adjacent.marker.slice(-1) &&
      Number.parseInt(item.marker, 10) + direction === Number.parseInt(adjacent.marker, 10)) {
    // Leave consecutive numbers in place, including at the 9 → 10 boundary.
    moving[0] = moving[0]!.replace(item.marker, adjacent.marker)
    other[0] = other[0]!.replace(adjacent.marker, item.marker)
    markerDelta = adjacent.marker.length - item.marker.length
  }
  const replaced = direction === -1 ? [...moving, ...other] : [...other, ...moving]
  rows.splice(Math.min(first, neighbor), replaced.length, ...replaced)
  const next = rows.join('\n')
  const offset = direction === -1 ? -previousWidth : other.join('\n').length + 1
  const position = (p: number) => p + offset + (item && p >= start + item.indent.length + item.marker.length ? markerDelta : 0)
  const caret = position(from)
  const selectionEnd = Math.min(next.length, position(to))
  return { value: next, caret, selectionEnd }
}

/**
 * Tick or untick one source line's task box, or null when it holds none.
 *
 * The box is the only thing rewritten: the marker and indent come back
 * untouched, and the line keeps its text — a rendered checkbox maps to this
 * one swap when the user clicks it.
 * @param line - one raw line of a memo body.
 * @returns the flipped line, or null when the line is not a task.
 */
export function flipTaskLine(line: string): string | null {
  const item = parseListLine(line)
  if (item === null || item.task === null) return null
  const tick = line.indexOf('[') + 1
  return line.slice(0, tick) + (item.task ? ' ' : 'x') + line.slice(tick + 1)
}

type ListLine = NonNullable<ReturnType<typeof parseListLine>>

function nextMarker(item: ListLine, first = false): string {
  const marker = item.marker.replace(/^\d+/, (n) => first ? '1' : String(Number(n) + 1))
  return marker + (item.task === null ? ' ' : ' [ ] ')
}

/**
 * Make room for an inserted number, or close the gap after indenting it.
 * The tail starts on the edited line. Skip descendants and stop at the first
 * break in the numbering so manually chosen numbers stay intact.
 */
function shiftSiblings(tail: string, changedLine: string, delta: 1 | -1): string {
  const item = parseListLine(changedLine)
  if (!item || !/^\d/.test(item.marker) || !tail.includes('\n')) return tail
  const delimiter = item.marker.slice(-1)
  let expected = Number.parseInt(item.marker, 10) + (delta === 1 ? 0 : 1)
  const lines = tail.split('\n')
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i] ?? ''
    const next = parseListLine(line)
    if (!next || next.indent.length < item.indent.length) break
    if (next.indent.length > item.indent.length) continue
    if (next.marker !== expected + delimiter || expected + delta > 999999999) break
    const rest = line.slice(next.indent.length + next.marker.length)
    lines[i] = next.indent + (expected + delta) + delimiter + rest
    expected++
  }
  return lines.join('\n')
}

/** A fresh empty item follows the numbering and style at its new depth. */
function emptyMarkerAt(value: string, start: number, depth: number, item: ListLine): string {
  while (start > 0) {
    const end = start - 1
    start = end === 0 ? 0 : value.lastIndexOf('\n', end - 1) + 1
    const previous = parseListLine(value.slice(start, end))
    if (previous === null || previous.indent.length < depth) break
    if (previous.indent.length === depth) return nextMarker(previous)
  }
  return nextMarker(item, true)
}

/** Indent the current line or selected lines, keeping the same text selected. */
export function indentLines(value: string, from: number, to: number, outdent: boolean): KeyEdit | null {
  const { start, end, lines } = selectedLines(value, from, to)
  const shift = (line: string) => outdent ? line.replace(/^(?: {1,2}|\t|　)/, '') : '  ' + line
  if (from === to && to === end) {
    const item = parseListLine(lines[0] ?? '')
    if (item?.text === '' && !isInsideFence(value, from)) {
      const indent = shift(item.indent)
      if (indent === item.indent) return null
      const line = indent + emptyMarkerAt(value, start, indent.length, item)
      const tail = shiftSiblings(value.slice(end), lines[0] ?? '', -1)
      return {
        value: value.slice(0, start) + line + shiftSiblings(tail, line, 1),
        caret: start + line.length,
      }
    }
  }

  let caret = from
  let selectionEnd = to
  let offset = start
  const run = lines.map((line) => {
    const next = shift(line)
    const delta = next.length - line.length
    // Removing an indent must not move a selection inside it onto the previous line.
    if (offset === start) caret += Math.max(delta, start - from)
    selectionEnd += Math.max(delta, offset - to)
    offset += line.length + 1
    return next
  }).join('\n')
  if (run === value.slice(start, end)) return null
  return { value: value.slice(0, start) + run + value.slice(end), caret, selectionEnd }
}

/**
 * What Enter on a list line should do, or null when Enter stays plain.
 *
 * A line carrying a list marker passes the marker on: the same bullet, the
 * next number, or a fresh unticked box — always with the line's own indent, so
 * a nested `1.` under a `*` item continues as `2.` at the same depth. An item
 * that holds nothing but its marker moves up one level or ends the list.
 * Inside a fenced block Enter is never touched.
 *
 * The caret may sit mid-line; text after it rides down to the new item, which
 * is the split every Markdown field performs.
 * @param value - the field's value.
 * @param caret - the collapsed caret offset.
 * @returns the continued value and caret, or null for a plain newline.
 */
export function continueListOnEnter(value: string, caret: number): KeyEdit | null {
  if (isInsideFence(value, caret)) return null
  const { start, end, lines } = selectedLines(value, caret, caret)
  const item = parseListLine(lines[0] ?? '')
  if (item === null || caret < end - item.text.length) return null
  if (item.text === '') {
    if (item.indent) return indentLines(value, caret, caret, true)
    return { value: value.slice(0, start) + value.slice(end), caret: start }
  }
  const line = item.indent + nextMarker(item)
  return {
    value: value.slice(0, caret) + '\n' + line + shiftSiblings(value.slice(caret), line, 1),
    caret: caret + 1 + line.length,
  }
}

