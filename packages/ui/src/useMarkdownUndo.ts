import { useLayoutEffect, useRef, type RefObject } from 'react'
import type { EditorDrafts } from './editor-drafts.ts'
import { MarkdownUndo, textareaHistory, type TextStep } from './editor-undo.ts'

function read(el: HTMLTextAreaElement, value = el.value): TextStep {
  return { value, start: el.selectionStart, end: el.selectionEnd, direction: el.selectionDirection }
}

/** Browser undo belongs to a DOM node and is lost on tab switches. Route all
 * note history commands through the same per-note timeline, including mobile
 * beforeinput events. A normal edit still uses the existing textarea path. */
export function useMarkdownUndo(
  field: RefObject<HTMLTextAreaElement>,
  drafts: EditorDrafts | undefined,
  slot: string | undefined,
  value: string,
  commit: (text: string, start: number, end?: number) => void,
) {
  const apply = useRef(commit)
  const active = useRef<MarkdownUndo>()
  useLayoutEffect(() => {
    const el = field.current
    if (!el || !slot || !drafts) return
    const prior = drafts.undo.resume(slot, el.value)
    const journal = new MarkdownUndo(read(el), prior?.mode === 'markdown' ? prior : undefined)
    active.current = journal
    if (prior?.mode !== 'markdown') drafts.undo.drop(slot)
    let before: TextStep | undefined
    let composing = false
    const save = () => drafts.undo.remember(slot, journal.state)
    const move = (forward: boolean) => {
      const now = read(el)
      if (composing || el.disabled || el.readOnly || journal.state.frame.value !== now.value) return
      const next = journal.move(forward, now)
      if (!next) return
      before = undefined
      apply.current(next.value, next.start, next.end)
      el.setSelectionRange(next.start, next.end, next.direction)
      save()
    }
    const key = (event: KeyboardEvent) => {
      if (event.defaultPrevented || composing || event.isComposing || event.keyCode === 229 ||
        event.altKey || !(event.ctrlKey || event.metaKey)) return
      const key = event.key.toLowerCase()
      if (key !== 'z' && (key !== 'y' || event.shiftKey)) return
      event.preventDefault()
      move(event.shiftKey || key === 'y')
    }
    const capture = (event: InputEvent) => {
      if (event.cancelable && !composing && !event.isComposing &&
          (event.inputType === 'historyUndo' || event.inputType === 'historyRedo')) {
        event.preventDefault()
        move(event.inputType === 'historyRedo')
        return
      }
      // Capture the selection before it moves without reading a long body twice.
      before = read(el, journal.state.frame.value)
    }
    const input = (event: Event) => {
      const from = before ?? journal.state.frame
      before = undefined
      // Programmatic replacements and undo already set the destination frame.
      const after = read(el)
      if (journal.state.frame.value === after.value) return
      const type = composing ? 'insertCompositionText' : (event as InputEvent).inputType
      journal.record(from, after, type, Date.now())
      save()
    }
    const start = () => { composing = true; journal.separate() }
    const end = () => { composing = false; journal.separate() }
    textareaHistory.set(el, { move, replace(after) {
      before = undefined
      if (journal.state.frame.value === after.value) return
      journal.record(read(el), after, 'insertReplacementText', Date.now())
      save()
    } })
    el.addEventListener('keydown', key)
    el.addEventListener('beforeinput', capture)
    el.addEventListener('input', input)
    el.addEventListener('compositionstart', start)
    el.addEventListener('compositionend', end)
    el.addEventListener('blur', end)
    return () => {
      active.current = undefined
      textareaHistory.delete(el)
      el.removeEventListener('keydown', key)
      el.removeEventListener('beforeinput', capture)
      el.removeEventListener('input', input)
      el.removeEventListener('compositionstart', start)
      el.removeEventListener('compositionend', end)
      el.removeEventListener('blur', end)
    }
  }, [drafts, slot, field])

  useLayoutEffect(() => {
    apply.current = commit
    const journal = active.current
    const el = field.current
    if (!journal || !slot || !el || journal.state.frame.value === value) return
    // An external body change (remote update or discard) is a new baseline.
    journal.state.frame = read(el)
    journal.state.undo.length = journal.state.redo.length = 0
    journal.separate()
    drafts?.undo.drop(slot)
  }, [value, commit, drafts, slot, field])
}
