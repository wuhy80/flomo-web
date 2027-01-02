import type { KeyboardEvent } from 'react'
import { formatActions, formatKey, markdownKeys } from './markdown-keys.ts'
import type { EditorDrafts } from './editor-drafts.ts'
import { textareaHistory } from './editor-undo.ts'
import { pairEdit } from './smart-edit.ts'

import { continueListOnEnter, indentLines, moveLines } from './format-tools.ts'
import type { FormatTools, KeyEdit } from './format-tools.ts'

/** Apply before the next keydown, even when Tab repeats faster than a frame. */
export function applyTextareaEdit(
  field: HTMLTextAreaElement,
  edit: KeyEdit,
  setValue: (value: string) => void,
): void {
  const { value, selectionDirection, scrollTop } = field
  const { value: next, caret, selectionEnd = caret } = edit
  field.focus()
  if (next !== value) {
    // Only replace the changed range so native text insertion keeps browser undo.
    let start = 0
    while (start < value.length && value[start] === next[start]) start++
    // When continuing a list before another line, the new and old text both
    // start with a newline at the caret. Inserting after that shared newline
    // would briefly put the native caret (and undo position) on the next row.
    const from = field.selectionStart
    if (start > from && caret >= from && next.slice(caret) === value.slice(field.selectionEnd)) {
      start = from
    }
    let end = value.length
    let nextEnd = next.length
    while (end > start && nextEnd > start && value[end - 1] === next[nextEnd - 1]) {
      end--
      nextEnd--
    }
    // Keep the user's selection, not the minimal replacement range. This
    // also covers webviews where insertText won't dispatch an input event.
    textareaHistory.get(field)?.replace({ value: next, start: caret, end: selectionEnd, direction: selectionDirection })
    field.setSelectionRange(start, end)
    field.ownerDocument.execCommand?.('insertText', false, next.slice(start, nextEnd))
    // Some webviews don't support insertText or an empty replacement.
    if (field.value !== next) field.value = next
    setValue(next)
  }
  field.setSelectionRange(caret, selectionEnd, selectionDirection)
  // A programmatic selection doesn't reliably reveal the new line. Renumbering
  // siblings can also scroll to the end of the replacement, past the actual caret.
  if (caret === next.length) field.scrollTop = field.scrollHeight
  else if (field.scrollTop > scrollTop && selectionEnd < next.length) field.scrollTop = scrollTop
}

/** IME confirmation belongs to the input method, including Safari's final keydown. */
export function composing(event: KeyboardEvent<HTMLTextAreaElement>): boolean {
  return event.nativeEvent.isComposing || event.keyCode === 229
}

/** Called after completion menus have had a chance to accept Enter or Tab. */
export function handlePair(event: KeyboardEvent<HTMLTextAreaElement>, setValue: (value: string) => void) {
  if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || composing(event)) return false
  const el = event.currentTarget
  const edit = pairEdit(el.value, el.selectionStart, el.selectionEnd, event.key)
  if (!edit) return false
  event.preventDefault()
  applyTextareaEdit(el, edit, setValue)
  return true
}

export function handleEditorKey(
  event: KeyboardEvent<HTMLTextAreaElement>,
  setValue: (value: string) => void,
  tools: FormatTools,
  editor?: { drafts?: EditorDrafts },
): void {
  if (event.defaultPrevented || handlePair(event, setValue)) return
  if (event.ctrlKey || event.metaKey) {
    const key = formatKey(event)
    if (!key || composing(event)) return
    const keys = markdownKeys(editor?.drafts)
    const action = formatActions.find(([id]) => keys[id] === key)
    if (!action || (!editor && !['bold', 'underline', 'mark'].includes(action[0]))) return
    event.preventDefault()
    if (!event.repeat) tools.wrapSelection(action[2], action[3])
    return
  }
  const field = event.currentTarget
  const { value, selectionStart: from, selectionEnd: to } = field
  let edit: KeyEdit | null
  if (event.altKey) {
    if (event.shiftKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return
    event.preventDefault()
    edit = moveLines(value, from, to, event.key === 'ArrowUp' ? -1 : 1)
  } else if (event.key === 'Tab') edit = indentLines(value, from, to, event.shiftKey)
  else if (event.key === 'Enter' && !event.shiftKey && from === to) {
    edit = continueListOnEnter(value, from)
  } else return
  if (!edit) return
  event.preventDefault()
  applyTextareaEdit(field, edit, setValue)
}
