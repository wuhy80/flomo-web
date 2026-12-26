import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { outlineText } from '@flomo/core'
import type { FlomoSession, SessionSnapshot } from './session.ts'
import type { EditorDrafts } from './editor-drafts.ts'
import { ModeIcon } from './EditorMode.tsx'

export function TabNotice({ drafts }: { drafts: EditorDrafts }) {
  const message = useSyncExternalStore(drafts.subscribe, () => drafts.tabNotice || drafts.historyWarning, () => '')
  if (!message) return null
  return <div className="fl-notice" role="status">{message}
    {drafts.tabNotice && <button className="fl-button fl-button-ghost" onClick={() => drafts.dismissNotice()}>知道了</button>}
  </div>
}

export function RecycleBin({ items, session, close }: {
  items: NonNullable<SessionSnapshot['trashed']>
  session: FlomoSession
  close: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [query, setQuery] = useState('')
  const [confirm, setConfirm] = useState('')
  const [message, setMessage] = useState('')
  const [limit, setLimit] = useState(20)
  useEffect(() => { dialog.current?.showModal() }, [])
  const entries = useMemo(() => items.map(item => ({ ...item, content: outlineText(item.content, true) })), [items])
  const needle = query.trim().toLowerCase()
  const results = entries.filter(item => Date.now() - item.deletedAt < 30 * 86400000 &&
    item.content.toLowerCase().includes(needle))
  return <dialog className="fl-history fl-trash" ref={dialog} onClose={close} aria-label="回收站">
    <header><strong>回收站 · {results.length}</strong>
      <button type="button" aria-label="关闭回收站" onClick={close}>×</button></header>
    <p>删除后保留 30 天，随笔记加密同步。恢复后保留原日期、笔记类型和引用。</p>
    <input type="search" aria-label="搜索回收站" placeholder="搜索已删除笔记" value={query}
      onChange={e => { setQuery(e.target.value); setLimit(20); setConfirm('') }} />
    {message && <p role="status">{message}</p>}
    {!results.length && <p>{query ? '没有匹配的笔记' : '回收站为空'}</p>}
    {results.slice(0, limit).map(item => <section key={item.id}>
      <header><ModeIcon outline={item.editorMode === 'outline'} />
        <small>{new Date(item.deletedAt).toLocaleDateString()} 删除 · 剩余 {Math.ceil(30 - (Date.now() - item.deletedAt) / 86400000)} 天</small>
      </header>
      <details><summary>{item.content.trim().split('\n')[0]?.slice(0, 85) || '图片笔记'}</summary>
        <pre>{item.content}</pre>
      </details>
      <footer>
        <button type="button" className="fl-trash-remove" onClick={() => {
          if (confirm !== item.id) { setConfirm(item.id); return }
          const removed = session.purgeMemo?.(item.id)
          setMessage(removed ? '已从回收站移除，原附件保留。' : '这篇笔记的状态已改变。')
          setConfirm('')
          if (removed) void session.save()
        }}>{confirm === item.id ? '确认彻底删除，无法撤销' : '彻底删除'}</button>
        {confirm === item.id && <button type="button" onClick={() => setConfirm('')}>取消</button>}
        <button type="button" onClick={() => {
          const restored = session.restoreMemo?.(item.id)
          setMessage(restored ? '已恢复到原日期，可在全部笔记中查看。' : '已过期或状态已改变。')
          setConfirm('')
          if (restored) void session.save()
        }}>恢复笔记</button>
      </footer>
    </section>)}
    {limit < results.length && <button type="button" onClick={() => setLimit(limit + 20)}>显示更多</button>}
    {session.getSnapshot().error && <p role="alert">{session.getSnapshot().error}</p>}
  </dialog>
}
