import { useLayoutEffect, useRef, useState } from 'react'
import type { EditorDrafts } from './editor-drafts.ts'
import { decodeViewParam, encodeViewParam, sameView, type FlomoView } from './views.ts'

interface Workspace {
  view: string
  page: number
  top: number
  locations?: Array<[string, number]>
}

/** Keep the last non-search view and a bounded list of note offsets in the encrypted workspace. */
export function useWorkspace(drafts: EditorDrafts | undefined, view: FlomoView, page: number,
  searching: boolean, setView: (view: FlomoView) => void, setPage: (page: number) => void) {
  const root = useRef<HTMLDivElement>(null)
  const [initial] = useState(() => {
    if (typeof location === 'undefined') return 'skip'
    const params = new URLSearchParams(location.hash.slice(1))
    if (params.has('memo') || params.has('compose') || location.search) return 'skip'
    return params.has('view') || params.has('page') ? 'address' : 'resume'
  })
  const [restored, setRestored] = useState<{ drafts: EditorDrafts; memo?: string }>()
  const pending = useRef<Workspace | null>(null)
  const positions = useRef(new Map<string, number>())
  const current = encodeViewParam(view)

  useLayoutEffect(() => {
    if (!drafts) {
      setRestored(undefined)
      pending.current = null
      positions.current.clear()
      return
    }
    if (restored?.drafts === drafts) return
    const saved = drafts.preference<Workspace | null>('workspace', null)
    positions.current.clear()
    if (Array.isArray(saved?.locations)) {
      for (const item of saved.locations.slice(-48)) {
        if (Array.isArray(item) && typeof item[0] === 'string' && item[0].startsWith('focus:') &&
          Number.isFinite(item[1]) && item[1] >= 0) positions.current.set(item[0], item[1])
      }
    }
    const previous = saved && typeof saved.view === 'string' ? decodeViewParam(saved.view) : null
    const canResume = saved && previous && Number.isSafeInteger(saved.page) && saved.page > 0 &&
      Number.isFinite(saved.top) && saved.top >= 0 && initial !== 'skip' &&
      (initial === 'resume' || (sameView(previous, view) && saved.page === page))
    if (canResume) {
      pending.current = saved
      setView(previous)
      setPage(saved.page)
      const params = new URLSearchParams(location.hash.slice(1))
      params.set('view', saved.view)
      if (saved.page > 1) params.set('page', String(saved.page))
      else params.delete('page')
      history.replaceState(null, '', '#' + params.toString())
    } else if (initial === 'skip' && current?.startsWith('focus:')) {
      pending.current = { view: current, page, top: 0 }
    }
    setRestored({ drafts, memo: canResume ? drafts.preference<string | undefined>('active-memo', undefined) : undefined })
  }, [drafts, restored, initial, view, page, setView, setPage])

  useLayoutEffect(() => {
    const node = root.current
    if (!drafts || restored?.drafts !== drafts || !node || searching || !current) return
    const focus = current.startsWith('focus:')
    const saved = pending.current ?? (focus ? { view: current, page, top: positions.current.get(current) ?? 0 } : null)
    pending.current = null
    let timer: ReturnType<typeof setTimeout> | undefined
    let frame = 0
    let attempts = 0
    const remember = () => {
      if (!focus || frame) return
      positions.current.delete(current)
      positions.current.set(current, Math.max(0, node.scrollTop))
      if (positions.current.size > 48) positions.current.delete(positions.current.keys().next().value!)
    }
    const store = () => {
      clearTimeout(timer)
      remember()
      if (!frame) void drafts.savePreference('workspace', {
        view: current, page, top: node.scrollTop, locations: [...positions.current],
      })
    }
    const schedule = () => {
      remember()
      clearTimeout(timer)
      timer = setTimeout(store, 180)
    }
    const stop = () => {
      cancelAnimationFrame(frame)
      frame = 0
    }
    const keyboard = (event: KeyboardEvent) => {
      stop()
      if (event.key === 'Enter' || event.key === 'Delete') remember()
    }
    const restore = () => {
      if (!saved) return
      node.scrollTop = saved.top
      if (node.scrollTop + 1 < saved.top && ++attempts < 45) frame = requestAnimationFrame(restore)
      else { stop(); schedule() }
    }
    if (saved && saved.view === current && saved.page === page) restore()
    else store()
    node.addEventListener('scroll', schedule)
    // Navigation can run before the browser emits the final scroll event.
    node.addEventListener('click', remember, true)
    node.addEventListener('pointerdown', stop)
    node.addEventListener('wheel', stop)
    node.addEventListener('keydown', keyboard, true)
    window.addEventListener('pagehide', store)
    return () => {
      stop()
      clearTimeout(timer)
      node.removeEventListener('scroll', schedule)
      node.removeEventListener('click', remember, true)
      node.removeEventListener('pointerdown', stop)
      node.removeEventListener('wheel', stop)
      node.removeEventListener('keydown', keyboard, true)
      window.removeEventListener('pagehide', store)
    }
  }, [drafts, restored, current, page, searching])
  return { root, resumeMemoId: restored?.memo }
}
