/**
 * A view that is fetched the first time it is rendered, then kept.
 *
 * The shell bundles everything the first screen needs. Views reached through a
 * deliberate click — a statistic, a tag list, a version history — are not that,
 * and each one in the entry chunk is bytes every visitor pays for on the slow
 * first load, to open something most of them never open. It is the trade
 * `DeferredTodoView` already made for the task page, factored so the smaller
 * views can make it too.
 *
 * An uncached view can fail to load offline; that is reported, with a way to
 * retry, rather than taking the unlocked app down with it.
 *
 * @module @flomo/ui/deferredView
 */

import { useEffect, useState } from 'react'
import type { ComponentType, ReactElement } from 'react'

/**
 * Wrap a component so it is loaded on first use.
 * @param load - the dynamic import.
 * @param pick - the component inside the loaded module.
 * @param label - what is loading, for the status and the failure.
 * @returns a component with the same props.
 */
export function deferredView<M, P extends object>(
  load: () => Promise<M>,
  pick: (module: M) => ComponentType<P>,
  label: string,
): ComponentType<P> {
  let cached: ComponentType<P> | undefined
  function Deferred(props: P): ReactElement {
    // A component is a function, so it has to be wrapped: bare, `useState`
    // would take it for a lazy initialiser and store what it returns.
    const [View, setView] = useState<ComponentType<P> | undefined>(() => cached)
    const [failed, setFailed] = useState(false)
    useEffect(() => {
      if (View || failed) return undefined
      let closed = false
      void load().then((module) => {
        cached = pick(module)
        // Wrapped for the same reason as the initialiser: passed bare, the
        // component is taken for an updater and called with the previous state —
        // which rendered it with no props at all and blanked the unlocked app.
        if (!closed) setView(() => cached)
      }).catch(() => { if (!closed) setFailed(true) })
      return () => { closed = true }
    }, [View, failed])
    if (View) return <View {...props} />
    if (failed) return <p role="alert">{label}加载失败，请检查网络。
      <button type="button" className="fl-button" onClick={() => setFailed(false)}>重新加载</button>
    </p>
    return <p className="fl-review-note" role="status">正在加载{label}…</p>
  }
  return Deferred
}
