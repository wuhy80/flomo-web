import { useLayoutEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'
import { applyPaint, changeLink, copyPaint, selectedLink, type LinkSelection, type Paint } from './inline-actions.ts'
import type { KeyEdit } from './format-tools.ts'

function LinkDialog({ link, close }: { link: LinkSelection; close: (edit?: KeyEdit) => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  const [label, setLabel] = useState(link.label)
  const [url, setUrl] = useState(link.url)
  const [message, notify] = useState('')
  useLayoutEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    dialog.querySelector<HTMLInputElement>(link.label ? '[name=url]' : '[name=label]')?.select()
    return () => dialog.close()
  }, [link])
  const apply = (remove = false) => {
    const edit = changeLink(link, label, remove ? undefined : url)
    if (edit) close(edit)
    else notify('请填写显示文字和有效的网址或本篇标题链接，文字不能含方括号。')
  }
  return <dialog className="fl-command-panel" ref={ref} aria-label="编辑链接"
    onCancel={e => { e.preventDefault(); close() }} onKeyDown={e => e.stopPropagation()}>
    <form className="fl-snippets" onSubmit={e => { e.preventDefault(); apply() }}>
      <header><strong>{link.existing ? '编辑链接' : '插入链接'}</strong>
        <button type="button" aria-label="关闭链接编辑" onClick={() => close()}>×</button>
      </header>
      <label>显示文字<input name="label" value={label} onChange={e => setLabel(e.target.value)} required /></label>
      <label>链接地址<input name="url" inputMode="url" value={url} onChange={e => setUrl(e.target.value)}
        placeholder="https://example.org/ 或 #标题" autoComplete="off" spellCheck={false} required /></label>
      {message && <div role="alert">{message}</div>}
      <footer>
        {link.existing && <button type="button" onClick={() => apply(true)}>移除链接</button>}
        <button type="button" onClick={() => close()}>取消</button>
        <button type="submit" className="fl-button fl-button-primary">应用</button>
      </footer>
    </form>
  </dialog>
}

export function useInlineTools(field: RefObject<HTMLTextAreaElement>,
  commit: (next: string, caret: number, end?: number) => void, notify: (message: string) => void) {
  const [link, editLink] = useState<LinkSelection>()
  const [paint, setPaint] = useState<Paint>([])
  const open = () => {
    const el = field.current
    if (!el) return
    const target = selectedLink(el.value, el.selectionStart, el.selectionEnd)
    if (!target) return notify('请在一行正文中选中文字，或把光标移到链接上。')
    editLink(target)
  }
  const copy = () => {
    const el = field.current
    if (!el) return
    const styles = copyPaint(el.value, el.selectionStart, el.selectionEnd)
    if (!styles.length) return notify('请先选中带有加粗、高亮等格式的文字。')
    setPaint(styles)
    notify('已复制格式，选中目标文字后点「应用格式刷」。')
  }
  const apply = () => {
    const el = field.current
    if (!el) return
    const edit = applyPaint(el.value, el.selectionStart, el.selectionEnd, paint)
    if (!edit) return notify('请选择一行内的普通文字，避免重复格式或跨过链接。')
    commit(edit.value, edit.caret, edit.selectionEnd)
    setPaint([])
    notify('已应用格式，可撤销。')
  }
  return {
    actions: [
      { name: '插入或编辑链接', terms: '修改地址 网址 url link', run: open },
      { name: '格式刷 · 复制格式', run: copy },
      ...(paint.length ? [
        { name: '应用格式刷', run: apply },
        { name: '取消格式刷', run: () => { setPaint([]); notify('已取消格式刷。') } },
      ] : []),
    ],
    buttons: <>
      <button type="button" aria-label="编辑链接" title="插入或编辑链接" onClick={open}>
        <svg viewBox="0 0 20 20" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.6"
          aria-hidden="true" strokeLinecap="round"><path d="m8 8 4-4a3 3 0 1 1 4 4l-3 3M7 9l-3 3a3 3 0 1 0 4 4l4-4m-5 1 6-6" /></svg>
      </button>
      <button type="button" aria-label={paint.length ? '应用格式刷' : '复制格式'} aria-pressed={!!paint.length}
        title={paint.length ? '应用格式刷' : '格式刷 · 复制格式'} onClick={paint.length ? apply : copy}>
        <svg viewBox="0 0 20 20" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.6"
          aria-hidden="true" strokeLinejoin="round"><path d="M4 3h12v6l-4 2v5a2 2 0 0 1-4 0v-5L4 9zM4 7h12M8 3v2" /></svg>
      </button>
    </>,
    dialog: link && <LinkDialog link={link} close={edit => {
      editLink(undefined)
      requestAnimationFrame(() => {
        const el = field.current
        if (!el?.isConnected) return
        el.focus({ preventScroll: true })
        if (!edit) return
        if (el.value !== link.source) return notify('正文已有变化，请重新选择。')
        commit(edit.value, edit.caret, edit.selectionEnd)
      })
    }} />,
  }
}
