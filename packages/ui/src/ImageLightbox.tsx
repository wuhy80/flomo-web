/** Full-screen preview shared by Markdown and outline images. */
import { createContext, useCallback, useContext, useLayoutEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { imageGroup, swipeStep } from './lightbox.ts'

const ImageZoomContext = createContext<((image: HTMLImageElement) => void) | null>(null)

export function useImageZoom() {
  return useContext(ImageZoomContext)
}

type Group = ReturnType<typeof imageGroup>

/** Capture the selected occurrence and the current note's display order.
 * Thumbnail owners retain their blob URLs for the lifetime of the preview. */
export function ImageZoom({ children, disabled }: { children: ReactNode; disabled?: boolean }) {
  const [group, setGroup] = useState<Group>()
  const open = useCallback((image: HTMLImageElement) => setGroup(imageGroup(image)), [])
  return <ImageZoomContext.Provider value={disabled ? null : open}>
    {children}
    {group && <ImageLightbox group={group} onClose={() => setGroup(undefined)} />}
  </ImageZoomContext.Provider>
}

function ImageLightbox({ group, onClose }: { group: Group; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const stage = useRef<HTMLDivElement>(null)
  const touch = useRef<{ x: number; y: number; id: number }>()
  const swiped = useRef(false)
  const [index, setIndex] = useState(group.index)
  const [natural, setNatural] = useState(false)
  const [failed, setFailed] = useState(false)
  const count = group.items.length
  const { src, alt } = group.items[index]!
  const step = (by: number) => {
    if (count < 2) return
    setIndex(at => (at + by + count) % count)
    setNatural(false)
    setFailed(false)
  }
  useLayoutEffect(() => {
    const el = dialog.current!
    el.showModal()
    // The native modal keeps keyboard focus inside and restores it on close.
    return () => el.close()
  }, [])
  useLayoutEffect(() => { stage.current?.scrollTo(0, 0) }, [index, natural])
  return <dialog ref={dialog} className="fl-lightbox" data-natural={natural}
    aria-label="图片预览" onCancel={event => { event.preventDefault(); onClose() }}
    onMouseDown={event => event.stopPropagation()}
    onClick={event => {
      event.stopPropagation()
      if (event.target === event.currentTarget) onClose()
    }}
    onKeyDown={event => {
      event.stopPropagation()
      if (event.altKey || event.ctrlKey || event.metaKey) return
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        event.preventDefault()
        step(event.key === 'ArrowLeft' ? -1 : 1)
      }
    }}>
    <div className="fl-lightbox-head">
      <span title={alt} aria-live="polite">{alt}</span>
      <button type="button" onClick={() => setNatural(!natural)} disabled={failed}>
        {natural ? '适应屏幕' : '原始尺寸'}
      </button>
      <button type="button" aria-label="关闭图片预览" title="关闭图片预览 (Esc)" onClick={onClose}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M6 18 18 6"/></svg>
      </button>
    </div>
    <div ref={stage} className="fl-lightbox-stage" data-swipe={count > 1 && !natural}
      onPointerDown={event => {
        swiped.current = false
        touch.current = event.isPrimary && event.pointerType === 'touch' && count > 1 && !natural
          ? { x: event.clientX, y: event.clientY, id: event.pointerId } : undefined
      }}
      onPointerCancel={() => { touch.current = undefined }}
      onPointerUp={event => {
        const start = touch.current
        touch.current = undefined
        if (!start || start.id !== event.pointerId) return
        const by = swipeStep(event.clientX - start.x, event.clientY - start.y)
        if (!by) return
        swiped.current = true
        step(by)
      }}
      onClick={event => {
        if (swiped.current) return
        if (event.target === event.currentTarget) onClose()
        else if (!failed) setNatural(!natural)
      }}>
      {failed ? <span role="status">图片加载失败</span> :
        <img key={index} src={src} alt={alt} draggable={false} onError={() => setFailed(true)} />}
    </div>
    {count > 1 && <div className="fl-lightbox-nav">
      <button type="button" aria-label="上一张" title="上一张 (←)" onClick={() => step(-1)}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 5-7 7 7 7"/></svg>
      </button>
      <span role="status" aria-atomic="true">{index + 1} / {count}</span>
      <button type="button" aria-label="下一张" title="下一张 (→)" onClick={() => step(1)}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 5 7 7-7 7"/></svg>
      </button>
    </div>}
  </dialog>
}
