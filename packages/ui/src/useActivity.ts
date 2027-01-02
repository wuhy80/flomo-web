import { useEffect, useMemo, useState } from 'react'
import { corpusStats, dayOf, heatmap, type Memo } from '@flomo/core'

/** Refresh at local midnight, including when a suspended tab wakes up. */
export function useActivity(memos: readonly Memo[], tagCount: number) {
  const [today, setToday] = useState(() => dayOf(new Date()))
  useEffect(() => {
    const now = new Date()
    const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
    const check = () => setToday(dayOf(new Date()))
    const timer = window.setTimeout(check, midnight.getTime() - now.getTime() + 100)
    document.addEventListener('visibilitychange', check)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', check)
    }
  }, [today])
  const counts = useMemo(() => heatmap(memos), [memos])
  const activity = useMemo(() => {
    const date = new Date()
    return { counts, stats: corpusStats(memos, tagCount, date, counts), today: date }
  }, [memos, tagCount, counts, today])
  return { activity, today }
}
