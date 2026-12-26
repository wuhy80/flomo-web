import { useEffect } from 'react'
import { flattenTodos, type Todo } from '@flomo/core'

/** Never persist diary text or task titles in the notification history. */
export function useTodoReminders(todos: readonly Todo[], enabled: boolean) {
  useEffect(() => {
    if (!enabled || typeof Notification === 'undefined') return
    const tasks = flattenTodos(todos).map(e => e.todo).filter(t => !t.completedAt && t.remind && t.time && (t.plan || t.due))
    if (!tasks.length) return
    const check = () => {
      if (Notification.permission !== 'granted') return
      const now = new Date()
      for (const task of tasks) {
        const due = new Date((task.plan ?? task.due) + 'T' + task.time)
        if (!(+due <= +now && +now - +due < 3600000)) continue
        const key = 'flomo:reminder:' + task.id
        const stamp = String(+due)
        if (delivered.get(key) === stamp) continue
        try { if (localStorage.getItem(key) === stamp) continue } catch { /* Memory fallback. */ }
        const record = () => {
          delivered.set(key, stamp)
          try { localStorage.setItem(key, stamp) } catch { /* Storage disabled. */ }
        }
        const title = 'flomo · 待办提醒'
        const options = { body: '有任务到了计划时间，打开 TODO 查看。', tag: key }
        try {
          const alert = new Notification(title, options)
          alert.onclick = () => { window.focus(); location.hash = 'view=todo'; alert.close() }
          record()
        } catch {
          // Android Chrome requires the service-worker API even for local alerts.
          if ('serviceWorker' in navigator && !pending.has(key)) {
            pending.add(key)
            void navigator.serviceWorker.getRegistration().then(async registration => {
              if (!registration || stopped) return
              await registration.showNotification(title, options)
              record()
            }).catch(() => {}).finally(() => pending.delete(key))
          }
        }
      }
    }
    let stopped = false
    const pending = new Set<string>()
    check()
    const id = window.setInterval(check, 15000)
    window.addEventListener('focus', check)
    return () => { stopped = true; window.clearInterval(id); window.removeEventListener('focus', check) }
  }, [enabled, todos])
}
const delivered = new Map<string, string>()
