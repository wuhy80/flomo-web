import { useEffect, useState } from 'react'
import type { TodoViewProps } from './TodoView.tsx'

type Module = typeof import('./TodoView.tsx')
let loaded: Module | undefined

export async function loadTodoView() {
  loaded ??= await import('./TodoView.tsx')
  return loaded
}

/** Keep task editing out of the initial notes bundle. An uncached route
 * can fail offline without taking the entire unlocked app down with it. */
export function DeferredTodoView(props: TodoViewProps) {
  const [view, setView] = useState(loaded)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    if (view || failed) return
    let closed = false
    void loadTodoView().then(module => {
      if (!closed) setView(module)
    }).catch(() => { if (!closed) setFailed(true) })
    return () => { closed = true }
  }, [view, failed])
  if (view) return <view.TodoView {...props} />
  if (failed) return <p role="alert">待办页面加载失败，请检查网络。
    <button type="button" className="fl-button" onClick={() => setFailed(false)}>重新加载</button>
  </p>
  return <p className="fl-review-note" role="status">正在加载待办…</p>
}
