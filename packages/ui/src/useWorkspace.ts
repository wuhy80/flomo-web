import { useLayoutEffect, useRef, useState } from 'react'
import type { EditorDrafts } from './editor-drafts.ts'
import { decodeViewParam, encodeViewParam, sameView, type FlomoView } from './views.ts'

interface Workspace {
  view: string
  page: number
  top: number
}

/** Only the last non-search workspace is kept, encrypted beside the editor position. */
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
  const current = encodeViewParam(view)

  useLayoutEffect(() => {
    if (!drafts) {
      setRestored(undefined)
      pending.current = null
      return
    }
    if (restored?.drafts === drafts) return
    const saved = drafts.preference<Workspace | null>('workspace', null)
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
    }
    setRestored({ drafts, memo: canResume ? drafts.preference<string | undefined>('active-memo', undefined) : undefined })
  }, [drafts, restored, initial, view, page, setView, setPage])

  useLayoutEffect(() => {
    const node = root.current
    if (!drafts || restored?.drafts !== drafts || !node || searching || !current) return
    const saved = pending.current
    pending.current = null
    let timer: ReturnType<typeof setTimeout> | undefined
    let frame = 0
    let attempts = 0
    const store = () => {
      clearTimeout(timer)
      if (!frame) void drafts.savePreference('workspace', { view: current, page, top: node.scrollTop })
    }
    const schedule = () => {
      clearTimeout(timer)
      timer = setTimeout(store, 180)
    }
    const stop = () => {
      cancelAnimationFrame(frame)
      frame = 0
    }
    const restore = () => {
      if (!saved) return
      node.scrollTop = saved.top
      if (node.scrollTop + 1 < saved.top && ++attempts < 45) frame = requestAnimationFrame(restore)
      else { stop(); schedule() }
    }
    if (saved && saved.view === current && saved.page === page) frame = requestAnimationFrame(restore)
    else store()
    node.addEventListener('scroll', schedule)
    node.addEventListener('pointerdown', stop)
    node.addEventListener('wheel', stop)
    node.addEventListener('keydown', stop)
    window.addEventListener('pagehide', store)
    return () => {
      stop()
      clearTimeout(timer)
      node.removeEventListener('scroll', schedule)
      node.removeEventListener('pointerdown', stop)
      node.removeEventListener('wheel', stop)
      node.removeEventListener('keydown', stop)
      window.removeEventListener('pagehide', store)
    }
  }, [drafts, restored, current, page, searching])
  return { root, resumeMemoId: restored?.memo }
}
