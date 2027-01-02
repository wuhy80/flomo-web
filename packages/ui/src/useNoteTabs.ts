import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { resolveLinkTarget, type Memo } from '@flomo/core'
import type { EditorDrafts } from './editor-drafts.ts'
import { readMemoDeepLink } from './deep-link.ts'
import { closeTab, readTabs, visitTab, type NoteTabs } from './note-tabs.ts'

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

  // Mount only the selected editor. Switching a tab stores no second copy of the text.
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
    if (!drafts || !active || !byId.has(active)) return
    const prior = previous.current
    previous.current = active
    setState(current => visitTab(current, active, prior))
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
  const close = (id: string) => {
    setState(current => closeTab(current, id))
    if (id !== active) return
    const next = state.recent.find(entry => entry !== id && state.tabs.includes(entry) && byId.has(entry))
      ?? tabs.find(memo => memo.id !== id)?.id
    if (next) open(next)
    else home()
  }
  const pick = (id: string, split: boolean) => {
    setPicker(undefined)
    if (split && active && active !== id) {
      setState(current => ({ ...visitTab(current, id), side: id }))
    } else if (active !== id) open(id)
  }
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
    tabs, recent, picker, quick, pick, close, changeEditor, wiki,
    matches: picker?.matches ? accessible(picker.matches) : memos,
    startSplit: () => setPicker({ split: true }),
    dismiss: () => setPicker(undefined),
    stopSplit: () => setState(current => ({ ...current, side: undefined })),
    editing: !!active && state.editing.includes(active),
    side: active && state.side && active !== state.side ? byId.get(state.side) : undefined,
  }
}
