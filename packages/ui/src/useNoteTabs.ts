import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { resolveLinkTarget, type Memo } from '@flomo/core'
import type { EditorDrafts } from './editor-drafts.ts'
import { readMemoDeepLink } from './deep-link.ts'
import {
  closeTab, moveTab, readTabs, reopenTab, splitWidth, togglePin, visitTab, type CloseMode, type NoteTabs,
} from './note-tabs.ts'

const key = 'note-tabs'
const empty: NoteTabs = { tabs: [], recent: [], editing: [] }
type Picker = { split: boolean; matches?: string[] }

export function useNoteTabs(drafts: EditorDrafts | undefined, memos: readonly Memo[], active: string | null,
  open: (id: string) => void, home: () => void) {
  const [picker, setPicker] = useState<Picker>()
  const [state, setState] = useState(empty)
  const [link] = useState(() => typeof location !== 'undefined' && !!readMemoDeepLink(location.hash))
  const deepLink = useRef(link)
  const loaded = useRef<EditorDrafts>()
  const persisted = useRef<NoteTabs>()
  const previous = useRef<string>()
  const byId = useMemo(() => {
    const map = new Map<string, Memo>()
    if (drafts) for (const memo of memos) map.set(memo.id, memo)
    return map
  }, [drafts, memos])
  const accessible = useMemo(() => (ids: readonly string[]) =>
    ids.map(id => byId.get(id)).filter((memo): memo is Memo => !!memo), [byId])

  // A new snapshot (e.g. autosave) shouldn't reorder recent visits while editing a split.
  useLayoutEffect(() => {
    if (loaded.current !== drafts) {
      setPicker(undefined)
      previous.current = undefined
      loaded.current = drafts
      persisted.current = drafts ? state : undefined
      const stored = drafts?.preference<NoteTabs | null>(key, null)
      const restored = stored ? readTabs(stored, new Set(byId.keys())) : empty
      if (drafts && deepLink.current) {
        deepLink.current = false
        setState({ ...restored, side: undefined, editing: restored.editing.filter(id => id !== active) })
      } else setState(restored)
    }
    if (!drafts) return
    const prior = previous.current
    previous.current = active && byId.has(active) ? active : undefined
    setState(current => {
      const missing = (id: string) => !byId.has(id)
      const clean = current.tabs.some(missing) || current.recent.some(missing) || current.closed?.some(tab => missing(tab.id))
        ? readTabs(current, new Set(byId.keys())) : current
      return active && active !== prior && byId.has(active) ? visitTab(clean, active, prior) : clean
    })
  }, [drafts, active, byId])

  useLayoutEffect(() => {
    if (drafts && state !== empty && persisted.current !== state) {
      void drafts.savePreference(key, state)
      persisted.current = state
    }
  }, [drafts, state])

  const changeEditor = useCallback((id: string, editing: boolean) => {
    setState(current => {
      if (!current.tabs.includes(id) || current.editing.includes(id) === editing) return current
      return { ...current, editing: editing ? [...current.editing, id] : current.editing.filter(item => item !== id) }
    })
  }, [])
  const tabs = useMemo(() => accessible(state.tabs), [state.tabs, accessible])
  const recent = useMemo(() => accessible(state.recent), [state.recent, accessible])
  const close = (id: string, mode: CloseMode = 'one') => {
    const remaining = closeTab(state, id, mode)
    if (remaining === state) return
    setState(remaining)
    if (!active || remaining.tabs.includes(active)) return
    const next = mode !== 'one' ? id : remaining.recent.find(entry => remaining.tabs.includes(entry) && byId.has(entry))
      ?? remaining.tabs[0]
    if (next) open(next)
    else home()
  }
  const lastClosed = state.closed?.[0] && byId.get(state.closed[0].id)
  const reopen = () => {
    if (!lastClosed) return
    setPicker(undefined)
    setState(reopenTab)
    open(lastClosed.id)
  }
  const pick = useCallback((id: string, split: boolean) => {
    setPicker(undefined)
    if (split && active && active !== id) {
      setState(current => ({ ...visitTab(current, id), side: id }))
    } else if (active !== id) open(id)
  }, [active, open])
  const quick = useCallback(() => setPicker({ split: false }), [])
  const wiki = (event: React.MouseEvent) => {
    if (!drafts || !(event.ctrlKey || event.metaKey || event.shiftKey) || event.altKey) return
    const link = (event.target as HTMLElement).closest<HTMLElement>('[data-wiki]')
    const target = link?.dataset.wiki
    if (!target || !link) return
    const matches = resolveLinkTarget(target, memos, link.closest<HTMLElement>('[data-memo-id]')?.dataset.memoId)
    if (!matches.length) return
    event.preventDefault()
    event.stopPropagation()
    const split = !!active && event.shiftKey
    if (matches.length === 1) pick(matches[0]!.id, split)
    else setPicker({ split, matches: matches.map(memo => memo.id) })
  }
  return {
    tabs, memos, recent, picker, quick, pick, close, changeEditor, wiki, lastClosed, reopen,
    pinned: state.pinned ?? [], width: splitWidth(state.width),
    resize: (width: number) => setState(current => ({ ...current, width: splitWidth(width) })),
    move: (id: string, index: number) => setState(current => moveTab(current, id, index)),
    pin: (id: string) => setState(current => togglePin(current, id)),
    matches: picker?.matches ? accessible(picker.matches) : memos,
    startSplit: () => setPicker({ split: true }),
    dismiss: () => setPicker(undefined),
    stopSplit: () => setState(current => ({ ...current, side: undefined })),
    editing: !!active && state.editing.includes(active),
    side: active && state.side && active !== state.side ? byId.get(state.side) : undefined,
  }
}
