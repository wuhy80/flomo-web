import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { RefObject } from 'react'
import { outlineText } from '@flomo/core'

import type { EditorDrafts, EditorModeName } from './editor-drafts.ts'
import { emptyDiary } from './editor-drafts.ts'
import { trimMemo } from './format-tools.ts'
import { characterCount } from './outline.ts'

export function useEditorCount(value: string, outline: boolean, field: RefObject<HTMLTextAreaElement>) {
  const previous = useRef<{ text: string; count: number }>()
  const stats = useMemo(() => {
    const text = outline ? outlineText(value) : value
    return { text, count: characterCount(text, previous.current, outline ? undefined : field.current?.selectionEnd) }
  }, [value, outline, field])
  useLayoutEffect(() => { previous.current = stats }, [stats])
  return stats.count
}

/** The timer lives with the session so navigating away doesn't cancel a diary save. */
export function useEditorDraft(
  drafts: EditorDrafts | undefined,
  slot: string,
  initial: string,
  autosave?: (text: string, base: string) => void,
  editorMode?: EditorModeName,
) {
  const capture = slot === drafts?.captureSlot
  const card = slot.startsWith('memo:')
  const existing = drafts?.get(slot)
  const restored = existing && !existing.submitted ? existing : undefined
  const [value, display] = useState(restored?.value ?? initial)
  const [status, setStatus] = useState(restored ? (capture ? '已恢复输入' : '已恢复草稿') : '')
  const base = useRef(restored?.base ?? initial)
  const ime = useRef(false)
  const previous = useRef(initial)
  // A cached diary or card can be open when the background read finishes.
  // Follow the cloud only while the field still shows the untouched snapshot.
  useLayoutEffect(() => {
    const prior = previous.current
    previous.current = initial
    if (capture || prior === initial || ime.current || restored || value !== prior) return
    base.current = initial
    display(initial)
    setStatus('')
  }, [initial, capture, restored, value])
  const conflict = card ? base.current !== initial && value !== initial :
    !!restored && restored.base !== initial && restored.value !== initial

  const schedule = useCallback((text: string, original: string) => {
    if (!autosave || !drafts || ime.current || original !== initial || !text.trim()) return
    if (!emptyDiary(slot, original) && emptyDiary(slot, text)) return
    drafts.schedule(slot, () => autosave(trimMemo(text), original))
  }, [autosave, drafts, initial, slot])

  // Re-arm an interrupted autosave after unlocking. A different remote version
  // always needs an explicit decision from the author.
  useEffect(() => {
    const entry = drafts?.get(slot)
    if (entry && !entry.submitted) schedule(entry.value, entry.base)
  }, [drafts, slot, schedule])

  const setValue = useCallback((text: string) => {
    display(text)
    if (!drafts) return
    const previous = drafts.get(slot)
    if (previous?.value === text && !previous.submitted) return
    if (!card && (!previous || previous.submitted)) base.current = initial
    if (text === initial && (card || !previous?.submitted)) {
      base.current = initial
      drafts.abandon(slot)
      setStatus('')
      return
    }
    const entry = { value: text, base: base.current, ...(editorMode ? { editorMode } : {}) }
    setStatus(capture ? '正在备份输入…' : '正在保存草稿…')
    // Paused, not immediate: see EditorDrafts.backup. The entry itself is live
    // at once, so restoring, conflict checks and the discard guard all read it.
    drafts.backup(slot, entry, (ok) => {
      if (drafts.get(slot) !== entry) return
      if (capture) setStatus(ok ? '输入已自动备份' : '输入仅保留在当前页面')
      else setStatus(ok ? '草稿已存本机' : '草稿仅保留在当前页面')
    })
    schedule(text, entry.base)
  }, [drafts, initial, slot, schedule, editorMode, capture, card])

  const acknowledge = useCallback((saved: string) => {
    base.current = saved
    setStatus('')
  }, [])

  const reset = useCallback(() => {
    drafts?.undo.drop(slot)
    drafts?.abandon(slot)
    base.current = initial
    display(initial)
    setStatus('')
  }, [drafts, slot, initial])

  const begin = useCallback(() => {
    const entry = drafts?.get(slot)
    const draft = entry && !entry.submitted ? entry : undefined
    base.current = draft?.base ?? initial
    display(draft?.value ?? initial)
    setStatus(draft ? '已恢复草稿' : '')
  }, [drafts, slot, initial])

  const sent = useCallback(() => {
    display('')
    setStatus('')
  }, [])

  return {
    value, setValue, reset, begin, sent, acknowledge, conflict,
    emptied: !!autosave && !emptyDiary(slot, initial) && emptyDiary(slot, value),
    status: restored ? status : '',
    onCompositionStart() {
      ime.current = true
      drafts?.cancel(slot)
    },
    onCompositionEnd() {
      ime.current = false
      const entry = drafts?.get(slot)
      if (entry && !entry.submitted) schedule(entry.value, entry.base)
    },
  }
}
