import { useEffect, useMemo, useState } from 'react'
import type { Memo } from '@flomo/core'
import { EditorDialog } from './EditorSafety.tsx'
import { memoModeSlot } from './editor-drafts.ts'
import { noteTitle } from './note-tabs.ts'
import type { FlomoSession } from './session.ts'
import { change, issueScanner, mentions, rename, reviewedChanges, titleRange } from './link-tools.ts'
import type { Change, Edit, Issue, Mention, Rename } from './link-tools.ts'

interface Props {
  note: Memo
  memos: readonly Memo[]
  session: FlomoSession
  readOnly: boolean
  onOpen: (id: string) => void
  onLink: (target: string) => void
  onEdit: (memo: Memo, content: string) => boolean
}
type Tab = '未链接提及' | '失效链接' | '重命名标题'
type Review = { note: Memo } & ({ item: Change } | { name: string; plan: Rename })

function excerpt(memo: Memo, edit: Edit) {
  const { content } = memo
  const left = Math.max(edit.start - 32, content.lastIndexOf('\n', edit.start - 1) + 1)
  const newline = content.indexOf('\n', edit.end)
  const right = Math.min(edit.end + 32, newline < 0 ? content.length : newline)
  return <>{content.slice(left, edit.start)}<mark>{content.slice(edit.start, edit.end)}</mark>{content.slice(edit.end, right)}</>
}

function protectedNotes(session: FlomoSession, memos: readonly Memo[]) {
  const editing = new Set(Array.from(document.querySelectorAll('.fl-memo-edit'),
    node => node.closest<HTMLElement>('[data-memo-id]')?.dataset.memoId))
  const pending = new Set(session.getSnapshot().pendingMemoIds)
  return (memo: Memo) => {
    if (editing.has(memo.id) || pending.has(memo.id) || memo.conflictOf) return true
    const drafts = session.drafts
    if (!drafts) return false
    const slot = 'memo:' + memo.id
    const modeSlot = memoModeSlot(memo, memos)
    return drafts.hasDraft(slot) || (modeSlot !== slot && drafts.hasDraft(modeSlot))
  }
}

function ReviewDialog({ review, close, save }: {
  review: Review
  close: () => void
  save: (selected: Change[]) => void
}) {
  const [omit, setOmit] = useState<Set<string>>(new Set())
  const updates = 'item' in review ? [review.item] : [review.plan.title, ...review.plan.references]
  const selected = updates.filter(item => !omit.has(item.memo.id))
  return <EditorDialog title={'item' in review ? '将提及转为双链' : '重命名标题并更新引用'} close={close}>
    <p>将修改 {selected.length} 篇笔记。请核对以下内容，确认后保存。</p>
    <div className="fl-link-review">
      {updates.map(({ memo, edits }, index) => <div className="fl-link-hit" key={memo.id}>
        <label>
          {index > 0 && <input type="checkbox" checked={!omit.has(memo.id)} onChange={e => {
            const next = new Set(omit)
            if (e.target.checked) next.delete(memo.id)
            else next.add(memo.id)
            setOmit(next)
          }} />}
          <strong>{noteTitle(memo)} · {edits.length} 处</strong>
        </label>
        {edits.map(edit => <p key={edit.start}>第 {edit.line} 行　{excerpt(memo, edit)} → <code>{edit.text}</code></p>)}
      </div>)}
      {'plan' in review && !!review.plan.skipped.length && <details>
        <summary>跳过 {review.plan.skipped.length} 项，相关链接可能需要手动调整</summary>
        {review.plan.skipped.map(({ memo, target, reason }, i) =>
          <p key={i}>{noteTitle(memo)} · [[{target}]] · {reason}</p>)}
      </details>}
    </div>
    <footer>
      <button className="fl-button fl-button-ghost" type="button" onClick={close}>取消</button>
      <button className="fl-button fl-button-primary" type="button" onClick={() => save(selected)}>确认并保存</button>
    </footer>
  </EditorDialog>
}

// Check the entire library only on request. Release the main thread between
// groups, and cancel work when the user switches tabs or locks the notebook.
function LinkCheck({ note, memos, onOpen, onLink }: Props) {
  const [all, setAll] = useState(false)
  const [scan, setScan] = useState<{ items: Issue[]; pending: boolean }>({ items: [], pending: true })
  const [limit, setLimit] = useState(20)
  useEffect(() => {
    const sources = all ? memos : [note]
    const check = issueScanner(memos)
    let index = 0
    let timer: ReturnType<typeof setTimeout>
    const items: Issue[] = []
    const step = () => {
      const budget = performance.now() + 8
      while (index < sources.length) {
        for (const issue of check(sources[index++]!)) items.push(issue)
        if (performance.now() >= budget) break
      }
      setScan({ items: items.slice(), pending: index < sources.length })
      if (index < sources.length) timer = setTimeout(step, 0)
    }
    setLimit(20)
    setScan({ items: [], pending: true })
    timer = setTimeout(step, 0)
    return () => clearTimeout(timer)
  }, [note, memos, all])
  return <>
    <p><label><input type="checkbox" checked={all} onChange={event => setAll(event.target.checked)} /> 检查全部笔记</label></p>
    <p role="status">{scan.pending ? '正在检查…' : !scan.items.length ? '未发现失效或指向多篇笔记的双链。' :
      '有 ' + scan.items.length + ' 条失效或指向多篇笔记的双链。'}</p>
    {scan.items.slice(0, limit).map(({ memo, target, reason }) => <div className="fl-link-hit" key={JSON.stringify([memo.id, target])}>
      <strong>[[{target}]]</strong>
      <p>{noteTitle(memo)} · {reason}</p>
      <div className="fl-link-actions">
        <button type="button" onClick={() => onLink(target)}>查看目标</button>
        {memo.id === note.id ? <button type="button" onClick={() => {
          const card = document.querySelector<HTMLElement>('.fl-reading-body .fl-memo')
          const targetLink = Array.from(card?.querySelectorAll<HTMLElement>('[data-wiki]') ?? [])
            .find(el => el.dataset.wiki === target)
          const node = targetLink ?? card
          node?.scrollIntoView({ block: 'center' })
          targetLink?.focus({ preventScroll: true })
        }}>定位原文</button> : <button type="button" onClick={() => onOpen(memo.id)}>打开来源</button>}
      </div>
    </div>)}
    {limit < scan.items.length && <button type="button" className="fl-button" onClick={() => setLimit(limit + 20)}>显示更多</button>}
  </>
}

function Mentions({ note, memos, onOpen, readOnly, preview }: Props & { preview: (item: Change) => void }) {
  const [limit, setLimit] = useState(20)
  const title = titleRange(note)?.name
  const list = useMemo(() => {
    const items: Mention[] = []
    for (const hit of mentions(note, memos)) {
      items.push(hit)
      if (items.length > limit) break
    }
    return items
  }, [note, memos, limit])
  if (!title) return <p>首行包含复杂格式，无法安全识别标题。可使用纯文本标题。</p>
  return <>
    <p>{list.length ? '其他笔记中提到了「' + title + '」。转为双链后会保留原文字样。' : '没有找到「' + title + '」的未链接提及。'}</p>
    {list.slice(0, limit).map(hit => <div className="fl-link-hit" key={hit.memo.id + '/' + hit.start}>
      <strong>{noteTitle(hit.memo)}</strong>
      <p>第 {hit.line} 行　{excerpt(hit.memo, hit)}</p>
      <div className="fl-link-actions">
        <button type="button" onClick={() => onOpen(hit.memo.id)}>打开来源</button>
        {!readOnly && <button type="button" onClick={() => preview(change(hit.memo, [hit]))}>转为双链</button>}
      </div>
    </div>)}
    {list.length > limit && <button type="button" className="fl-button" onClick={() => setLimit(limit + 20)}>显示更多</button>}
  </>
}

export function LinkTools(props: Props) {
  const { note, memos, session, readOnly, onEdit } = props
  const [tab, setTab] = useState<Tab>('未链接提及')
  const [review, setReview] = useState<Review>()
  const [error, setError] = useState('')
  const [result, setResult] = useState('')
  const title = titleRange(note)?.name
  const [name, setName] = useState(title ?? '')
  const preview = (item?: Change) => {
    setError('')
    setResult('')
    const busy = protectedNotes(session, memos)
    if (item) {
      if (busy(item.memo)) return setError('来源笔记正在编辑或尚未同步，请稍后再试。')
      setReview({ note, item })
    } else {
      const plan = rename(note, name.trim(), memos, busy)
      if ('error' in plan) return setError(plan.error)
      setReview({ note, name: name.trim(), plan })
    }
  }
  const save = (selected: Change[]) => {
    setReview(undefined)
    const snapshot = session.getSnapshot()
    const current = snapshot.memos.find(m => m.id === note.id)
    if (!review || snapshot.status !== 'unlocked' || snapshot.preview || !current ||
        current.content !== review.note.content || current.updatedAt !== review.note.updatedAt) {
      return setError('当前笔记已有变化，请重新预览。')
    }
    const busy = protectedNotes(session, snapshot.memos)
    let approved: Change[]
    if ('plan' in review) {
      const fresh = rename(current, review.name, snapshot.memos, busy)
      if ('error' in fresh) return setError(fresh.error)
      approved = reviewedChanges(selected, [fresh.title, ...fresh.references])
    } else {
      const source = snapshot.memos.find(m => m.id === review.item.memo.id)
      approved = source && !busy(source) ? reviewedChanges(selected, [change(source, review.item.edits)]) : []
    }
    if (!approved.length || approved[0] !== selected[0]) return setError('笔记已有变化或正在编辑，请重新预览。')
    let saved = 0
    try {
      for (const { memo, content } of approved) {
        if (!onEdit(memo, content)) {
          if (!saved) break
          continue
        }
        saved++
        const slot = 'memo:' + memo.id
        session.drafts?.undo.drop(slot)
        void session.drafts?.put(slot, { value: content, base: memo.content, editorMode: memo.editorMode, submitted: { id: memo.id, content } })
      }
    } catch {
      setError('未能完成全部修改，请检查笔记后重试。')
    }
    if (saved) void session.save()
    const skipped = selected.length - saved
    const manual = 'plan' in review ? review.plan.skipped.length : 0
    setResult('已更新 ' + saved + ' 篇笔记。' + (skipped ? '另有 ' + skipped + ' 篇发生变化或正在编辑，已跳过。' : '') +
      (manual ? '预览中跳过的 ' + manual + ' 项引用仍需手动检查。' : ''))
  }
  return <>
    <div className="fl-link-actions" role="group" aria-label="双链操作">
      {(['未链接提及', '失效链接', '重命名标题'] as const).map(key =>
        (!readOnly || key !== '重命名标题') && <button key={key} type="button" aria-pressed={tab === key}
          onClick={() => { setTab(key); setError(''); setResult(''); setName(title ?? '') }}>{key}</button>)}
    </div>
    {tab === '失效链接' ? <LinkCheck {...props} /> : tab === '未链接提及' ?
      <Mentions {...props} preview={preview} /> : !title ? <p>首行包含复杂格式，请在编辑器中修改。</p> :
      <form onSubmit={event => { event.preventDefault(); preview() }}>
        <p>修改首行标题「{title}」，并检查其他笔记中的引用。仅更新能唯一定位的双链。</p>
        <div className="fl-link-actions">
          <input aria-label="新标题" maxLength={192} value={name} onChange={e => { setName(e.target.value); setError(''); setResult('') }} />
          <button type="submit" disabled={readOnly || !name.trim() || name.trim() === title}>预览修改</button>
        </div>
      </form>}
    {error && <p role="alert">{error}</p>}
    {result && <p role="status">{result}</p>}
    {review && <ReviewDialog review={review} close={() => setReview(undefined)} save={save} />}
  </>
}
