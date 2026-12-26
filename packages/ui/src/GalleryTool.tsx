import { useEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'
import { InlineImage, type MarkdownBodyProps } from './MarkdownBody.tsx'
import { editGallery, galleryGroups, type GalleryGroup } from './gallery-edit.ts'
import type { LiveRow } from './markdown-live.ts'

interface Props {
  field: RefObject<HTMLTextAreaElement>
  rows: LiveRow[]
  value: string
  readImage: MarkdownBodyProps['readImage']
  commit: (text: string, caret: number) => void
}

export function GalleryTool({ field, rows, value, readImage, commit }: Props) {
  const trigger = useRef<HTMLButtonElement>(null)
  const dialog = useRef<HTMLDialogElement>(null)
  const [groups, setGroups] = useState<GalleryGroup[]>([])
  const [index, setIndex] = useState(0)
  const [columns, setColumns] = useState(2)
  const [gap, setGap] = useState(8)
  const current = groups[index]
  const choose = (groups: GalleryGroup[], at: number) => {
    setIndex(at)
    setColumns(groups[at]!.settings?.columns ?? 2)
    setGap(groups[at]!.settings?.gap ?? 8)
  }
  useEffect(() => {
    if (groups.length) dialog.current?.showModal()
  }, [groups])
  useEffect(() => { dialog.current?.close() }, [value])
  const open = () => {
    const el = field.current
    if (!el || el.value !== value) return
    const groups = galleryGroups(rows, el.selectionStart, el.selectionEnd)
    if (!groups.length) return
    const distance = (group: GalleryGroup) => Math.max(0, group.start - el.selectionEnd, el.selectionStart - group.end)
    const at = groups.reduce((best, group, i) => distance(group) < distance(groups[best]!) ? i : best, 0)
    choose(groups, at)
    setGroups(groups)
  }
  const save = (remove = false) => {
    if (!current || field.current?.value !== value) return
    const edit = editGallery(value, current, remove ? undefined : { columns, gap })
    dialog.current?.close()
    if (!edit) return
    commit(edit.value, edit.caret)
    // A gallery-only document would immediately expose its raw comments
    // if the editor kept focus after the undoable insertion.
    if (!current.start && current.end === value.length) trigger.current?.focus({ preventScroll: true })
  }

  return <>
    <button type="button" ref={trigger} className="fl-md-choice" aria-label="图片画廊" title="组合相邻图片或调整画廊"
      aria-haspopup="dialog" onMouseDown={event => event.preventDefault()} onClick={open}>
      <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.35" aria-hidden="true">
        <rect x="1.5" y="1.5" width="13" height="13" rx="2"/><path d="M8 1.5v13M1.5 8h13"/>
      </svg>画廊
    </button>
    {current && <dialog ref={dialog} className="fl-image-dialog fl-gallery-dialog" aria-label="图片画廊设置"
      onClose={() => setGroups([])} onClick={event => event.stopPropagation()} onKeyDown={event => event.stopPropagation()}>
      <header><strong>图片画廊</strong>
        <button type="button" aria-label="关闭画廊设置" onClick={() => dialog.current?.close()}>×</button>
      </header>
      {groups.length > 1 && <label>图片组
        <select value={index} onChange={e => choose(groups, Number(e.target.value))}>
          {groups.map((g, i) => <option key={g.start} value={i}>
            第 {g.line + 1} 行 · {g.images.length} 张{g.settings ? ' · 已组合' : ''} · {g.images[0]!.value.slice(0, 24) || '图片'}
          </option>)}
        </select>
      </label>}
      <div className="fl-gallery" style={{ gridTemplateColumns: 'repeat(' + columns + ', minmax(0, 1fr))', gap }}>
        {current.images.map((image, i) => <InlineImage key={i} alt={image.value} url={image.url} width={image.width} readImage={readImage} />)}
      </div>
      <div className="fl-gallery-options" role="group" aria-label="画廊列数">列数
        {[2, 3, 4].map(n => <button type="button" key={n} aria-pressed={columns === n} onClick={() => setColumns(n)}>{n} 列</button>)}
      </div>
      <div className="fl-gallery-options" role="group" aria-label="图片间距">间距
        {[4, 8, 12].map((n, i) => <button type="button" key={n} aria-pressed={gap === n}
          onClick={() => setGap(n)}>{['紧凑', '适中', '宽松'][i]}</button>)}
      </div>
      <small>{current.images.length} 张图片 · {current.settings ? '解散后恢复原有顺序和尺寸。' : '可先在正文选中相邻的图片行，再点「画廊」。'}</small>
      <footer>
        {current.settings && <button type="button" onClick={() => save(true)}>解散画廊</button>}
        <button type="button" onClick={() => save()}
          disabled={current.settings?.columns === columns && current.settings.gap === gap}>
          {current.settings ? '保存设置' : '组合为画廊'}
        </button>
      </footer>
    </dialog>}
  </>
}
