import { useMemo, useRef, useState } from 'react'
import { outlineText, type Memo } from '@flomo/core'
import { VersionDiff } from './EditorSafety.tsx'
import { noteTitle } from './note-tabs.ts'
import type { FlomoSession, SessionSnapshot } from './session.ts'

type Review = { copy: Memo; original?: Memo; slot: string; base: string }

export function ConflictNotice({ session, state }: { session: FlomoSession; state: SessionSnapshot }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [review, setReview] = useState<Review>()
  const [merged, setMerged] = useState('')
  const [status, setStatus] = useState('')
  const [closeFailed, setCloseFailed] = useState(false)
  const [message, setMessage] = useState('')
  const [saving, setSaving] = useState(false)
  const [selected, setSelected] = useState('')
  const copies = useMemo(() => state.conflictCopies ? state.memos.filter(m => m.conflictOf) : [],
    [state.conflictCopies, state.memos])
  const drafts = session.drafts
  const recovered = drafts?.mergeDrafts().find(([slot]) => !copies.some(m => slot === 'merge:' + m.id))
  const current = copies.find(m => m.id === selected) ?? copies[0]
  const other = (state.conflictCopies ?? 0) - copies.length
  const diff = useMemo(() => review && <VersionDiff
    initial={outlineText(review.original?.content ?? '', true)} value={outlineText(review.copy.content, true)}
    left={review.original ? '原笔记' : '原笔记已不在列表中'} right="冲突副本" />, [review])
  function open(copy: Memo) {
    const original = state.memos.find(m => m.id === copy.conflictOf)
    const slot = 'merge:' + copy.id
    const base = JSON.stringify([copy.updatedAt, original?.id, original?.updatedAt])
    const draft = drafts?.get(slot)
    setReview({ original, copy, slot, base })
    setMerged(draft?.value ?? copy.content)
    setStatus(!draft ? '' : draft.base === base ? '已恢复本机合并草稿' : '版本已变化，请核对恢复的合并草稿。')
    setCloseFailed(false)
    setMessage('')
    dialog.current?.showModal()
  }
  function edit(value: string) {
    if (!review) return
    setMerged(value)
    if (!drafts) return
    if (value === review.copy.content) {
      drafts.discard(review.slot)
      setStatus('')
      return
    }
    setStatus('正在备份合并草稿…')
    const draft = { value, base: review.base }
    drafts.backup(review.slot, draft, ok => {
      if (drafts.get(review.slot) === draft) setStatus(ok ? '合并草稿已存本机' : '备份失败，请先复制保留。')
    })
  }
  async function close() {
    if (saving) return
    if (review && drafts && merged !== review.copy.content) {
      setSaving(true)
      const ok = await drafts.put(review.slot, { value: merged, base: review.base })
      setSaving(false)
      if (!ok) {
        setCloseFailed(true)
        setMessage('合并草稿无法写入本机，请先复制正文再关闭。')
        return
      }
    }
    dialog.current?.close()
  }
  function recover() {
    if (!recovered || !drafts) return
    const [slot, draft] = recovered
    const memo = session.add(draft.value, undefined, draft.editorMode)
    if (!memo) return
    drafts.submitted(slot, memo.id, memo.content)
    setSelected('')
    void session.save()
  }
  async function resolve(keep: boolean) {
    if (!review || !session.resolveConflict) return
    if (keep && merged !== review.copy.content &&
        !window.confirm('保留两份原文会丢弃正在编辑的合并草稿。确认继续吗？')) return
    setSaving(true)
    try {
      await session.resolveConflict(review.copy, review.original, keep ? undefined : merged)
      drafts?.discard(review.slot)
      dialog.current?.close()
    } catch (e) {
      setMessage(e instanceof Error ? e.message : '处理失败，请重新核对。')
    } finally { setSaving(false) }
  }
  if (!review && !state.conflictCopies && !recovered) return null
  const busy = saving || state.saving || state.syncing
  return <>
    {recovered && !review && <div className="fl-notice fl-conflict-notice" role="status">
      <span>冲突副本已不在列表中，本机还有合并草稿。{recovered[1].value.trim().slice(0, 36)}</span>
      <button type="button" className="fl-button" disabled={busy || !recovered[1].value.trim()} onClick={recover}>草稿另存为笔记</button>
      <button type="button" className="fl-button" onClick={() => {
        if (!window.confirm('确定放弃这份本机合并草稿吗？')) return
        drafts?.discard(recovered[0])
        setSelected(recovered[0])
      }}>放弃合并草稿</button>
    </div>}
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
      onCancel={e => { e.preventDefault(); void close() }}
      onClose={() => { setReview(undefined); setMerged('') }}>
      <header><strong>对比冲突版本</strong>
        <button type="button" aria-label="关闭对比" onClick={() => void close()}>×</button>
      </header>
      {review && <>
        <div className="fl-version-diff">{diff}</div>
        {(review.original || merged !== review.copy.content) && <>
          <label htmlFor="merged-note-content">合并后的正文</label>
          <textarea id="merged-note-content" value={merged} disabled={saving} onChange={e => edit(e.target.value)} />
          {status && <small role="status">{status}</small>}
          <p>初始内容为副本。合并会更新原笔记，保留双方附件，并把副本移入回收站。</p>
        </>}
        {message && <div role="alert">{message}</div>}
        <footer>
          {closeFailed && <button type="button" disabled={saving} onClick={() => {
            if (!window.confirm('确定放弃本机合并草稿并关闭吗？')) return
            drafts?.discard(review.slot)
            dialog.current?.close()
          }}>放弃草稿并关闭</button>}
          <button type="button" disabled={busy} onClick={() => void resolve(true)}>
            {review.original ? '保留两份' : '保留为独立笔记'}</button>
          {review.original && <button type="button" disabled={busy || !merged.trim()}
            onClick={() => void resolve(false)}>合并到原笔记</button>}
        </footer>
      </>}
    </dialog>
  </>
}
