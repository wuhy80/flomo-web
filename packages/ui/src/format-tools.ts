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

import { calloutHeader, fenceDepthAt, isInsideFence, markdownLines, parseListLine, tokenizeInline } from '@flomo/core'
import { insertFootnote } from './footnotes.ts'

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
  insertFootnote(): void
  /** Replace the selection with `text`, parking the caret `caretOffset` in. */
  insertTemplate(text: string, caretOffset: number): void
  /** Toggle a list marker of `kind` over the selected lines. */
  toggleList(kind: ListKind): void
  /** The toolbar and Tab operate on the same lines. */
  indent(outdent: boolean): void
  /** Wrap (or unwrap) the current selection with an inline format pair. */
  wrapSelection(before: string, after: string): void
}

/** Use a longer delimiter than any literal run in the selection. Padding
 * keeps a leading or trailing tick from merging with that delimiter. */
export function codeDelimiters(text: string) {
  let width = 1
  for (const run of text.matchAll(/`+/g)) width = Math.max(width, run[0].length + 1)
  const ticks = '`'.repeat(width)
  const pad = /^`|`$/.test(text) || (text.startsWith(' ') && text.endsWith(' ') && /[^ ]/.test(text))
  return { before: ticks + (pad ? ' ' : ''), after: (pad ? ' ' : '') + ticks }
}

// The floating controls and keyboard commands use the same toggle rules.
export function selectionPair(current: string, start: number, end: number, before: string, after: string) {
  const selected = current.slice(start, end)
  if (before === '`' && after === '`' && !selected.includes('\n')) {
    const code = selected.startsWith('`') && selected.endsWith('`') ? tokenizeInline(selected) : []
    if (code.length === 1 && code[0]?.type === 'code') {
      const width = (selected.length - code[0].value.length) / 2
      return { before: selected.slice(0, width), after: selected.slice(-width), wrappedOutside: false, wrappedInside: true }
    }
    const pair = codeDelimiters(selected)
    let wrappedOutside = current.slice(Math.max(0, start - pair.before.length), start) === pair.before &&
      current.startsWith(pair.after, end)
    // A pasted sample can use more ticks than strictly necessary.
    if (current[start - 1] === '`' && current[end] === '`') {
      let width = 1
      while (current[start - width - 1] === '`' && current[end + width] === '`') width++
      if (width > pair.before.length) {
        pair.before = pair.after = '`'.repeat(width)
        wrappedOutside = true
      }
    }
    return { ...pair, wrappedOutside, wrappedInside: false }
  }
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
    !(before === '*' && selected.startsWith('**') && selected.endsWith('**')) &&
    selected.startsWith(before) &&
    selected.endsWith(after)
  return { before, after, wrappedInside, wrappedOutside }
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
    insertFootnote(): void {
      const el = getEl()
      if (!el) return
      const edit = insertFootnote(el.value, el.selectionEnd)
      if (edit) commit(edit.value, edit.caret)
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
      const protectedRows = protectedLines(value, start, lines.length)
      const items = lines.map(parseListLine)
      const remove = lines.every((line, i) => {
        if (protectedRows[i]) return true
        if (line.trim() === '') return lines.length > 1
        const item = items[i]
        if (!item) return false
        if (item.task !== null) return kind === 'task'
        return kind === (/\d/.test(item.marker) ? 'ol' : 'ul')
      })
      let number = 0
      const rewritten = lines.map((line, i) => {
        // A single blank line starts a list. Blank separators in a selection stay blank.
        if (protectedRows[i] || (lines.length > 1 && line.trim() === '')) return line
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
      if (selected.includes('\n') || (before === '*' && selected.length >= 4 &&
          selected.startsWith('**') && selected.endsWith('**'))) {
        const next = formatLines(current, start, end, before, after)
        if (next !== selected) commit(current.slice(0, start) + next + current.slice(end), start, start + next.length)
        return
      }
      const pair = selectionPair(current, start, end, before, after)
      before = pair.before
      after = pair.after
      const { wrappedOutside, wrappedInside } = pair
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

/** Avoid breaking table delimiters or changing example code during bulk edits. */
function protectedLines(value: string, start: number, count: number) {
  const first = start === 0 ? 0 : value.lastIndexOf('\n', start - 1) + 1
  const protectedRows: boolean[] = []
  for (const { offset, literal, table } of markdownLines(value)) {
    if (offset < first) continue
    protectedRows.push(literal || !!table)
    if (protectedRows.length === count) break
  }
  return protectedRows
}

/** Keep structural prefixes, blank lines, hard breaks and fenced examples intact. */
function formatLines(value: string, start: number, end: number, left: string, right: string) {
  const lines = value.slice(start, end).split('\n')
  const protectedRows = protectedLines(value, start, lines.length)
  let offset = start
  const parts = lines.map((line, i) => {
    const full = value.slice(offset ? value.lastIndexOf('\n', offset - 1) + 1 : 0, offset + line.length)
    offset += line.length + 1
    if (protectedRows[i] || !line.trim() || /^\s*(?:\||---+\s*$)/.test(full)) return { lead: line }
    const item = parseListLine(full)
    const quote = /^> ?(.*)$/.exec(full)
    const title = quote && calloutHeader(quote[1]!)?.title
    const content = title ?? item?.text ?? full.replace(/^\s*(?:#{1,6}\s+|> ?)?/, '')
    const lead = line.slice(0, Math.max(0, line.length - content.length))
    const body = line.slice(lead.length).trimEnd()
    const tail = line.slice(lead.length + body.length)
    if (left === '`' && right === '`') {
      const pair = selectionPair(body, 0, body.length, left, right)
      return { lead, body, tail, wrapped: pair.wrappedInside, pair }
    }
    const bold = left === '*' && body.length >= 4 && body.startsWith('**') && body.endsWith('**')
    const wrapped = bold ? body.length >= 6 && body.startsWith('**_') && body.endsWith('_**')
      : body.length >= left.length + right.length && body.startsWith(left) && body.endsWith(right)
    return { lead, body, tail, wrapped, bold }
  })
  const remove = parts.every(p => !p.body || p.wrapped)
  return parts.map(({ lead, body, tail, wrapped, bold, pair }) => {
    if (!body) return lead + (tail ?? '')
    if (bold) {
      const next = remove ? '**' + body.slice(3, -3) + '**' : wrapped ? body : '**_' + body.slice(2, -2) + '_**'
      return lead + next + tail
    }
    const before = pair?.before ?? left
    const after = pair?.after ?? right
    const next = remove ? body.slice(before.length, -after.length) : wrapped ? body
      : before + body + after
    return lead + next + tail
  }).join('\n')
}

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
  const root = parseListLine(lines[0]!)
  if (root && !isInsideFence(value, start) && lines.every((line) => {
    const item = parseListLine(line)
    return item && item.indent.length >= root.indent.length
  })) {
    const depth = root.indent.length
    const indent = shift(root.indent)
    if (indent === root.indent) return null
    const rest = value.slice(end).split('\n')
    let stop = 1
    while (stop < rest.length && (parseListLine(rest[stop]!)?.indent.length ?? -1) > depth) stop++
    const branch = lines.concat(rest.slice(1, stop))
    const after = stop < rest.length ? '\n' + rest.slice(stop).join('\n') : ''
    const prefix = value.slice(0, start)
    let tail = after
    // Remove old sibling numbers in reverse, then make space at the new level.
    for (const line of branch.slice().reverse()) {
      if (parseListLine(line)?.indent.length === depth) tail = shiftSiblings(tail, line, -1)
    }
    let caret = from
    let selectionEnd = to
    let at = start
    let moved = ''
    for (const line of branch) {
      const item = parseListLine(line)!
      let next = indent + line.slice(depth)
      if (item.indent.length === depth) {
        const previous = prefix + moved
        const marker = emptyMarkerAt(previous, previous.length, indent.length, item)
        if (!item.text && from === to && to === end) next = indent + marker
        else if (/^\d/.test(item.marker)) {
          const number = /^\d+/.exec(marker)?.[0] ?? '1'
          next = next.replace(/\d+/, number)
        }
        tail = shiftSiblings(tail, next, 1)
      }
      const map = (pos: number) => pos < at ? 0 : pos < at + item.indent.length + item.marker.length
        ? Math.max(indent.length - depth, at - pos) : next.length - line.length
      caret += map(from)
      selectionEnd += map(to)
      moved += next + '\n'
      at += line.length + 1
    }
    const result = { value: prefix + moved.slice(0, -1) + tail, caret }
    return !root.text && from === to && to === end ? result : { ...result, selectionEnd }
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
 * Inside a fenced block only its enclosing quote markers continue.
 *
 * The caret may sit mid-line; text after it rides down to the new item, which
 * is the split every Markdown field performs.
 * @param value - the field's value.
 * @param caret - the collapsed caret offset.
 * @returns the continued value and caret, or null for a plain newline.
 */
export function continueListOnEnter(value: string, caret: number): KeyEdit | null {
  const depth = fenceDepthAt(value, caret)
  if (depth !== null) {
    if (!depth) return null
    const line = value.lastIndexOf('\n', caret - 1) + 1
    const prefix = '> '.repeat(depth)
    let at = line
    for (let i = 0; i < depth; i++) {
      at++
      if (value[at] === ' ' || value[at] === '\t') at++
    }
    if (caret < at) return null
    return { value: value.slice(0, caret) + '\n' + prefix + value.slice(caret), caret: caret + prefix.length + 1 }
  }
  const { start, end, lines } = selectedLines(value, caret, caret)
  const item = parseListLine(lines[0] ?? '')
  if (!item && lines[0]?.startsWith('> ') && caret >= start + 2) {
    if (!lines[0].slice(2).trim()) return { value: value.slice(0, start) + value.slice(end), caret: start }
    return { value: value.slice(0, caret) + '\n> ' + value.slice(caret), caret: caret + 3 }
  }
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

