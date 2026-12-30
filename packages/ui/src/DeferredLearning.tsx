import { useEffect, useState, type ComponentProps } from 'react'
import type { LearningView } from './LearningView.tsx'

type Module = typeof import('./LearningView.tsx')
let loaded: Module | undefined

/** Load the reader only for a visit or a vault with a connected inbox. */
export function DeferredLearning(props: ComponentProps<typeof LearningView>) {
  const [view, setView] = useState(loaded)
  const [failed, setFailed] = useState(false)
  const [background, setBackground] = useState(false)
  useEffect(() => {
    if (props.active || view) return
    const timer = window.setTimeout(() => setBackground(true), 2500)
    return () => window.clearTimeout(timer)
  }, [props.active, view])
  useEffect(() => {
    if (view || failed || (!background && !props.active)) return
    let closed = false
    void import('./LearningView.tsx').then(module => {
      loaded = module
      if (!closed) setView(module)
    }).catch(() => { if (!closed) setFailed(true) })
    return () => { closed = true }
  }, [view, failed, background, props.active])
  if (view) return <view.LearningView {...props} />
  if (!props.active) return null
  if (failed) return <p role="alert">每日认知加载失败，请检查网络。
    <button type="button" className="fl-button" onClick={() => setFailed(false)}>重新加载</button>
  </p>
  return <p className="fl-review-note" role="status">正在打开每日认知…</p>
}
