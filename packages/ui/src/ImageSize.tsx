import { createContext, useContext, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'

export type Resize = (index: number, url: string, alt: string, width?: number) => void
export const ImageSizeContext = createContext<Resize | undefined>(undefined)

/** Preview the drag locally and make one undoable edit on release. */
export function ImageSize({ width, url, alt, children }: {
  width?: number; url: string; alt: string; children: ReactNode
}) {
  const resize = useContext(ImageSizeContext)
  const tile = useRef<HTMLSpanElement>(null)
  const [drag, setDrag] = useState<{ x: number; width: number; pointer: number }>()
  const [preview, setPreview] = useState<number>()
  const [measured, setMeasured] = useState<number>()
  const bounded = (value: number) => Math.max(48, Math.min(4096, Math.round(value)))
  const current = () => tile.current?.querySelector('img')?.getBoundingClientRect().width || width || 240
  const apply = (size?: number) => {
    const node = tile.current
    const owner = node?.closest('.fl-md-row, .fl-md-preview, .fl-outline-images')
    if (!node || !owner || !resize) return
    const index = Array.from(owner.querySelectorAll('.fl-image-size')).indexOf(node)
    if (index >= 0) resize(index, url, alt, size)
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
