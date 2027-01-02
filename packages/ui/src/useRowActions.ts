import { useLayoutEffect, useRef } from 'react'

/** Memoized rows read the latest committed model in event handlers only.
 * Rendered values are passed as ordinary props, so React can compare them. */
export function useRowActions<T>(actions: T) {
  const ref = useRef(actions)
  useLayoutEffect(() => { ref.current = actions })
  return ref
}
