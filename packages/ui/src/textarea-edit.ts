import type { KeyboardEvent } from 'react'

import { continueListOnEnter, indentLines } from './format-tools.ts'
import type { KeyEdit } from './format-tools.ts'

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
    let end = value.length
    let nextEnd = next.length
    while (end > start && nextEnd > start && value[end - 1] === next[nextEnd - 1]) {
      end--
      nextEnd--
    }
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
export function handleListKey(
  event: KeyboardEvent<HTMLTextAreaElement>,
  setValue: (value: string) => void,
): void {
  if (event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented) return
  const field = event.currentTarget
  const { value, selectionStart: from, selectionEnd: to } = field
  let edit: KeyEdit | null
  if (event.key === 'Tab') edit = indentLines(value, from, to, event.shiftKey)
  else if (event.key === 'Enter' && !event.shiftKey && from === to) {
    edit = continueListOnEnter(value, from)
  } else return
  if (!edit) return
  event.preventDefault()
  applyTextareaEdit(field, edit, setValue)
}
