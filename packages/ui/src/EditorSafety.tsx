import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { EditorDrafts, EditorModeName } from './editor-drafts.ts'

export interface NoteActions {
  create: (content: string, mode?: EditorModeName) => void
  append?: (id: string, content: string) => boolean
  save: (automatic?: boolean) => void
}
export const NoteActionsContext = createContext<NoteActions | undefined>(undefined)
export const SyncContext = createContext('')

export function SaveFeedback({ status, drafts, slot, saved }: {
  status: string; drafts?: EditorDrafts; slot: string; saved: boolean | 'auto'
}) {
  const sync = useContext(SyncContext)
  // Only this label subscribes to sync transitions. MemoItem intentionally
  // skips rendering when a write finishes without changing memo content.
  const pending = drafts?.get(slot)?.submitted
  const message = status || (pending ? sync || '待同步' : saved === 'auto' ? '已自动保存' : saved ? '已保存' : '')
  return message ? <span className="fl-draft-status" role="status" title={message}>{message}</span> : null
}

export function EditorDialog({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const dialog = ref.current!
    const source = document.activeElement
    dialog.showModal()
    return () => {
      // The browser may reset the live editor selection when returning focus.
      // Preserve it before the editor's own unmount handler records its position.
      if (source instanceof HTMLTextAreaElement && source.isConnected) {
        const { selectionStart, selectionEnd, selectionDirection } = source
        dialog.close()
        source.setSelectionRange(selectionStart, selectionEnd, selectionDirection)
      } else dialog.close()
    }
  }, [])
  return <dialog ref={ref} className="fl-edit-dialog" aria-label={title}
    onKeyDown={e => e.stopPropagation()} onCancel={e => { e.preventDefault(); close() }}>
    <header><strong>{title}</strong>
      <button type="button" className="fl-button fl-button-ghost" aria-label="关闭" onClick={close}>×</button>
    </header>
    {children}
  </dialog>
}

export function ExitDraft({ keep, discard, close, automatic }: {
  keep?: () => void; discard: () => void; close: () => void; automatic?: boolean
}) {
  return <EditorDialog title="有尚未保存的修改" close={close}>
    <p>{automatic && '放弃修改只会撤回上次保存之后的改动。'}{keep ? '保留后，下次编辑这条笔记时可继续写。' : '放弃后，本次修改将丢失。'}</p>
    <footer>
      <button className="fl-button fl-button-ghost" type="button" onClick={discard}>放弃修改</button>
      <button className="fl-button" type="button" onClick={close}>继续编辑</button>
      {keep && <button className="fl-button fl-button-primary" type="button" onClick={keep}>保留草稿</button>}
    </footer>
  </EditorDialog>
}

export function VersionDiff({ initial, value, left, right }: {
  initial: string; value: string; left: string; right: string
}) {
  const [diff, setDiff] = useState<{ initial: string; value: string; body: ReactNode }>()
  useEffect(() => {
    let active = true
    void import('./History.tsx').then(({ comparison }) => {
      if (active) setDiff({ initial, value, body: comparison(initial, value, [left, right]) })
    }).catch(() => { /* Offline, keep the plain side-by-side comparison. */ })
    return () => { active = false }
  }, [initial, value, left, right])
  return diff && diff.value === value && diff.initial === initial ? diff.body : <>
    <section><strong>{left}</strong><pre>{initial}</pre></section>
    <section><strong>{right}</strong><pre>{value}</pre></section>
  </>
}

export function CompareDraft({ initial, value, overwrite, reset, close, mode }: {
  initial: string; value: string; overwrite: () => void; reset: () => void; close: () => void; mode: EditorModeName
}) {
  const notes = useContext(NoteActionsContext)
  return <EditorDialog title="笔记已有更新" close={close}>
    <p>请核对两个版本。覆盖后，将以当前草稿为准。</p>
    <div className="fl-edit-versions fl-version-diff">
      <VersionDiff initial={initial} value={value} left="已保存版本" right="当前草稿" />
    </div>
    <footer>
      <button className="fl-button fl-button-ghost" type="button" onClick={close}>继续编辑</button>
      <button className="fl-button" type="button" disabled={!value.trim()} onClick={overwrite}>确认覆盖</button>
      {notes && <button className="fl-button fl-button-primary" type="button" disabled={!value.trim()}
        onClick={() => { notes.create(value, mode); reset() }}>草稿另存为副本</button>}
    </footer>
  </EditorDialog>
}
