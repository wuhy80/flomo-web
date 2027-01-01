import { createContext, useContext, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { clipboardPng } from './clipboard.ts'
import type { ImageChange } from './image-size.ts'
import type { EditorImages } from './useEditorImages.tsx'

export type Resize = (index: number, url: string, alt: string, width?: ImageChange) => boolean
type Options = { alt: string; width: number; apply: (edit: ImageChange) => boolean; image?: HTMLImageElement | null }
const ImagePickerContext = createContext<((options: Options) => void) | undefined>(undefined)
export const ImageSizeContext = createContext<Resize | undefined>(undefined)
export const ImageUploadContext = createContext<EditorImages['upload']>(undefined)

/** Preview the drag locally and make one undoable edit on release. */
export function ImageSize({ width, url, alt, children }: {
  width?: number; url: string; alt: string; children: ReactNode
}) {
  const resize = useContext(ImageSizeContext)
  const open = useContext(ImagePickerContext)
  const latest = useRef(resize)
  latest.current = resize
  const tile = useRef<HTMLSpanElement>(null)
  const [drag, setDrag] = useState<{ x: number; width: number; pointer: number }>()
  const [preview, setPreview] = useState<number>()
  const [measured, setMeasured] = useState<number>()
  const bounded = (value: number) => Math.max(48, Math.min(4096, Math.round(value)))
  const current = () => tile.current?.querySelector('img')?.getBoundingClientRect().width || width || 240
  const apply = (size?: ImageChange) => {
    const node = tile.current
    const owner = node?.closest('.fl-md-row, .fl-md-preview, .fl-outline-images')
    if (!node || !owner || !latest.current || !node.isConnected) return false
    const index = Array.from(owner.querySelectorAll('.fl-image-size')).indexOf(node)
    return index >= 0 && latest.current(index, url, alt, size)
  }
  const cancel = () => { setDrag(undefined); setPreview(undefined) }
  useEffect(() => {
    const doc = tile.current?.ownerDocument
    if (!doc || !drag) return
    // The textarea keeps focus during a drag. Escape must not close its editor.
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      cancel()
    }
    doc.addEventListener('keydown', escape, true)
    return () => doc.removeEventListener('keydown', escape, true)
  }, [drag])
  if (!resize && !width) return children
  return <span ref={tile} className="fl-image-size" data-sized={!!(preview ?? width)}
    onLoadCapture={resize ? () => setMeasured(Math.round(current())) : undefined}
    data-dragging={preview !== undefined} style={{ width: preview ?? width }}>
    {children}
    {resize && <>
      <button type="button" className="fl-image-options" aria-label="图片选项" title="图片选项"
        onMouseDown={e => e.preventDefault()} onClick={e => {
          e.stopPropagation()
          open?.({ alt, width: width ?? Math.round(current()), apply, image: tile.current?.querySelector('img') })
        }} />

      <button className="fl-size-handle" type="button" aria-label="调整图片宽度" role="slider"
        aria-valuemin={48} aria-valuemax={4096} aria-valuenow={preview ?? width ?? measured ?? 240}
        onFocus={() => setMeasured(Math.round(current()))}
        title="左右拖动调整宽度，也可用方向键调整，双击恢复默认"
        onPointerDown={(e) => {
          if (e.button !== 0 || !e.isPrimary) return
          e.preventDefault()
          e.currentTarget.setPointerCapture(e.pointerId)
          setDrag({ x: e.clientX, width: current(), pointer: e.pointerId })
        }}
        onPointerMove={(e) => {
          if (drag?.pointer === e.pointerId) {
            const delta = e.clientX - drag.x
            setPreview(Math.abs(delta) >= 2 ? bounded(drag.width + delta) : undefined)
          }
        }}
        onPointerUp={(e) => {
          if (drag?.pointer !== e.pointerId) return
          cancel()
          if (Math.abs(e.clientX - drag.x) >= 2) apply(bounded(drag.width + e.clientX - drag.x))
        }}
        onPointerCancel={cancel} onLostPointerCapture={cancel}
        onDoubleClick={(e) => { e.stopPropagation(); apply() }}
        onKeyDown={(e) => {
          if (e.key === 'Home' || e.key === 'Enter') apply()
          else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
            apply(bounded((width ?? current()) + (e.key === 'ArrowRight' ? 1 : -1) * (e.shiftKey ? 50 : 10)))
          } else return
          e.preventDefault()
          e.stopPropagation()
          // Native undo in Markdown briefly focuses the source textarea.
          if (e.currentTarget.isConnected) e.currentTarget.focus({ preventScroll: true })
        }}
      />
      {preview !== undefined ? <span className="fl-size-badge" aria-hidden="true">{preview} px</span>
        : width && <button type="button" className="fl-size-reset" title="恢复默认大小" aria-label="恢复图片默认大小"
          onMouseDown={(e) => e.preventDefault()} onClick={(e) => { e.stopPropagation(); apply() }}>
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.55" aria-hidden="true">
            <path d="M3 3v4h4M3 7a5 5 0 1 1 .5 4" />
          </svg>
        </button>}
    </>}
  </span>
}

export function ImageOptions({ picker, children }: { picker: EditorImages; children: ReactNode }) {
  const [options, setOptions] = useState<Options>()
  const [message, setMessage] = useState('')
  const dialog = useRef<HTMLDialogElement>(null)
  const [label, setLabel] = useState('')
  const [size, setSize] = useState('')
  useEffect(() => { if (options) dialog.current?.showModal() }, [options])
  return <ImagePickerContext.Provider value={item => {
    setLabel(item.alt)
    setSize(String(item.width))
    setMessage('')
    setOptions(item)
  }}>
    <ImageUploadContext.Provider value={picker?.upload}>{children}</ImageUploadContext.Provider>
    {options && <dialog ref={dialog} onClose={() => setOptions(undefined)} className="fl-image-dialog" aria-label="编辑图片" onMouseDown={e => e.stopPropagation()}
        onClick={e => e.stopPropagation()} onKeyDown={e => e.stopPropagation()}>
        <header><strong>编辑图片</strong><button type="button" aria-label="关闭图片选项" onClick={() => dialog.current?.close()}>×</button></header>
        <label>图片说明<input value={label} onChange={e => setLabel(e.target.value)} /></label>
        <button type="button" disabled={label === options.alt || /[\]\n]/.test(label)}
          onClick={() => { dialog.current?.close(); options.apply({ alt: label }) }}>保存说明</button>
        <label>显示宽度<input type="number" min="48" max="4096" value={size} onChange={e => setSize(e.target.value)} /> px</label>
        <button type="button" disabled={!Number.isInteger(+size) || +size < 48 || +size > 4096}
          onClick={() => { dialog.current?.close(); options.apply(+size) }}>设置宽度</button>
        <footer>
          <button type="button" onClick={async () => {
            try {
              const image = options.image
              if (!image) throw Error()
              await navigator.clipboard.write([new ClipboardItem({ 'image/png': clipboardPng(image) })])
              setMessage('图片已复制')
            } catch { setMessage('无法直接复制，可右键或长按图片复制。') }
          }}>复制图片</button>
          {picker?.available && <button type="button" disabled={picker.busy} onClick={() => {
            dialog.current?.close()
            picker.pick(snippet => {
              const ref = /^!\[图片\]\(([^)]+)\)$/.exec(snippet)?.[1]
              return !!ref && options.apply({ url: ref })
            }, true)
          }}>替换图片</button>}
          <button type="button" onClick={() => {
            if (!window.confirm('移除此处的图片引用？原附件会保留。')) return
            dialog.current?.close()
            options.apply('remove')
          }}>移除图片</button>
        </footer>
        {message && <small role="status">{message}</small>}
      </dialog>}
  </ImagePickerContext.Provider>
}
