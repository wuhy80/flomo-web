import { useState } from 'react'
import { ModeIcon } from './EditorMode.tsx'
import { MarkdownBody } from './MarkdownBody.tsx'
import { OutlineReader } from './OutlineView.tsx'
import type { FoldState } from './outline-display.ts'
import { SAVED_DRAFT_LIMIT } from './editor-drafts.ts'
import type { EditorDrafts, SavedDraft } from './editor-drafts.ts'
import { trimMemo } from './format-tools.ts'
import type { FlomoSession } from './session.ts'

interface Props {
  session: FlomoSession
  drafts: EditorDrafts
  items: readonly SavedDraft[]
  onCompose: () => void
  onOpen: (id: string) => void
  readImage: FlomoSession['readImage']
}

function DraftBody({ item, readImage }: { item: SavedDraft; readImage: Props['readImage'] }) {
  const [folded, setFolded] = useState<FoldState>([])
  const props = { content: item.value, readImage, compactCode: true }
  return <div className="fl-memo-body">
    {item.editorMode === 'outline'
      ? <OutlineReader {...props} folded={folded} changeFolds={setFolded} />
      : <MarkdownBody {...props} />}
  </div>
}

export function DraftView({ session, drafts, items, onCompose, onOpen, readImage }: Props) {
  const [confirm, setConfirm] = useState('')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<{ text: string; id?: string }>()
  const noteId = notice?.id
  const pending = noteId && items.some(item => item.submitted?.id === noteId)
  const { saving } = session.getSnapshot()
  const occupied = !!drafts.get(drafts.captureSlot)
  const resume = async (slot: string) => {
    setBusy(true)
    const ok = await drafts.resumeDraft(slot)
    setBusy(false)
    if (ok) onCompose()
    else setNotice({ text: '未能恢复到输入框，请检查浏览器存储或刷新后重试。' })
  }
  const convert = async (slot: string) => {
    setConfirm('')
    setBusy(true)
    try {
      const memo = drafts.convertDraft(slot, (value, mode) => session.add(trimMemo(value), undefined, mode))
      if (!memo) {
        setNotice({ text: '草稿状态已变化，请刷新后重试。' })
        return
      }
      setNotice({ text: '已转为笔记', id: memo.id })
      await session.save()
    } catch {
      setNotice({ text: '转换失败，草稿已保留。' })
    } finally {
      setBusy(false)
    }
  }
  return <section className="fl-drafts" aria-label="草稿列表">
    <div className="fl-draft-summary">
      <span>本机加密保存，超过 {SAVED_DRAFT_LIMIT} 条自动删除最早的草稿。</span>
      <strong>{items.length} / {SAVED_DRAFT_LIMIT}</strong>
    </div>
    {notice && <div className="fl-notice" role="status">
      <span>{pending ? (saving ? '正在同步笔记…' : '笔记尚未同步，已保留本机草稿。') : notice.text}</span>
      {noteId && <button type="button" className="fl-draft-link" onClick={() => onOpen(noteId)}>查看笔记</button>}
    </div>}
    {occupied && <div className="fl-notice">
      <span>输入框里还有内容，先发送或存为草稿，就能继续编辑其他草稿。</span>
      <button type="button" className="fl-draft-link" onClick={onCompose}>返回输入框</button>
    </div>}
    {!items.length && <div className="fl-empty">
      <p>还没有草稿。在快速记录中点「存为草稿」，就能留到这里继续写。</p>
      {!occupied && <button type="button" className="fl-button" onClick={onCompose}>去写一条</button>}
    </div>}
    {items.map(item => <article key={item.slot} className="fl-draft-card">
      <header>
        <ModeIcon outline={item.editorMode === 'outline'} />
        <time dateTime={new Date(item.savedAt).toISOString()}>
          {new Date(item.savedAt).toLocaleString('zh-CN', { dateStyle: 'medium', timeStyle: 'short' })}
        </time>
      </header>
      <DraftBody item={item} readImage={readImage} />
      <footer>
        {item.submitted ? <>
          <span>待同步 · 已保留草稿</span>
          <button type="button" className="fl-button" disabled={saving}
            onClick={() => void session.save()}>{saving ? '同步中…' : '重试同步'}</button>
        </> : confirm === item.slot ? <>
          <span>删除后无法恢复</span>
          <button type="button" className="fl-button" onClick={() => setConfirm('')}>取消</button>
          <button type="button" className="fl-button fl-button-danger" onClick={() => {
            const ok = drafts.deleteDraft(item.slot)
            setNotice({ text: ok ? '已删除草稿' : '草稿状态已变化，请刷新后重试。' })
            setConfirm('')
          }}>确认删除</button>
        </> : <>
          <button className="fl-button fl-button-ghost" type="button" disabled={busy}
            onClick={() => setConfirm(item.slot)}>删除</button>
          <button className="fl-button" type="button" disabled={busy || occupied}
            onClick={() => void resume(item.slot)}>继续编辑</button>
          <button className="fl-button fl-button-primary" type="button" disabled={busy}
            onClick={() => void convert(item.slot)}>转为笔记</button>
        </>}
      </footer>
    </article>)}
  </section>
}
