import { useMemo, useRef, useState } from 'react'
import { outlineText, type Memo } from '@flomo/core'
import { VersionDiff } from './EditorSafety.tsx'
import { noteTitle } from './note-tabs.ts'
import type { FlomoSession, SessionSnapshot } from './session.ts'

type Review = { copy: Memo; original?: Memo }

export function ConflictNotice({ session, state }: { session: FlomoSession; state: SessionSnapshot }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [review, setReview] = useState<Review>()
  const [merged, setMerged] = useState('')
  const [message, setMessage] = useState('')
  const [saving, setSaving] = useState(false)
  const [selected, setSelected] = useState('')
  const copies = useMemo(() => state.conflictCopies ? state.memos.filter(m => m.conflictOf) : [],
    [state.conflictCopies, state.memos])
  const current = copies.find(m => m.id === selected) ?? copies[0]
  const other = (state.conflictCopies ?? 0) - copies.length
  const diff = useMemo(() => review && <VersionDiff
    initial={outlineText(review.original?.content ?? '', true)} value={outlineText(review.copy.content, true)}
    left={review.original ? '原笔记' : '原笔记已不在列表中'} right="冲突副本" />, [review])
  function open(copy: Memo) {
    const original = state.memos.find(m => m.id === copy.conflictOf)
    setReview({ original, copy })
    setMerged(copy.content)
    setMessage('')
    dialog.current?.showModal()
  }
  async function resolve(keep: boolean) {
    if (!review || !session.resolveConflict) return
    setSaving(true)
    try {
      await session.resolveConflict(review.copy, review.original, keep ? undefined : merged)
      dialog.current?.close()
    } catch (e) {
      setMessage(e instanceof Error ? e.message : '处理失败，请重新核对。')
    } finally { setSaving(false) }
  }
  if (!review && !state.conflictCopies) return null
  const busy = saving || state.saving || state.syncing
  return <>
    {other > 0 && <div className="fl-notice" role="status">有 {other} 条待办在其他设备也被修改，已保留两份，请核对。</div>}
    {current && <div className="fl-notice fl-conflict-notice" role="status">
      <span>有 {copies.length} 篇笔记在多台设备上修改过，已保留两份。</span>
      {copies.length > 1 && <select aria-label="选择待处理笔记" value={current.id} onChange={e => setSelected(e.target.value)}>
        {copies.map((copy, index) => <option key={copy.id} value={copy.id}>
          {index + 1}. {noteTitle(copy).slice(0, 44)}
        </option>)}
      </select>}
      {session.resolveConflict && <button type="button" className="fl-button fl-button-ghost"
        onClick={() => open(current)}>对比处理</button>}
    </div>}
    <dialog ref={dialog} className="fl-history fl-conflict" aria-label="对比冲突版本" onKeyDown={e => e.stopPropagation()}
      onClose={() => { setReview(undefined); setMerged('') }}>
      <header><strong>对比冲突版本</strong>
        <button type="button" aria-label="关闭对比" onClick={() => dialog.current?.close()}>×</button>
      </header>
      {review && <>
        <div className="fl-version-diff">{diff}</div>
        {review.original && <>
          <label htmlFor="merged-note-content">合并后的正文</label>
          <textarea id="merged-note-content" value={merged} onChange={e => setMerged(e.target.value)} />
          <p>初始内容为副本。合并会更新原笔记，保留双方附件，并把副本移入回收站。</p>
        </>}
        {message && <div role="alert">{message}</div>}
        <footer>
          <button type="button" disabled={busy} onClick={() => void resolve(true)}>
            {review.original ? '保留两份' : '保留为独立笔记'}</button>
          {review.original && <button type="button" disabled={busy || !merged.trim()}
            onClick={() => void resolve(false)}>合并到原笔记</button>}
        </footer>
      </>}
    </dialog>
  </>
}
