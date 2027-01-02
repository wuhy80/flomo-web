import { useLayoutEffect, useRef, type RefObject } from 'react'
import type { DocumentHit } from './markdown-document.ts'

const limit = 500

/** Retain the mirror and its text/mark pairs across edits. Updating a word
 * near the end should not invalidate layout for all preceding matches. */
function mirror(layer: HTMLDivElement) {
  const pairs: { gap: Text; mark: HTMLElement; label: Text }[] = []
  const tail = document.createTextNode('')
  layer.append(tail, '\u200b')
  return (value: string, hits: DocumentHit[], from: number) => {
    const count = Math.min(limit, hits.length - from)
    while (pairs.length > count) {
      const { gap, mark } = pairs.pop()!
      gap.remove()
      mark.remove()
    }
    let start = 0
    for (let i = 0; i < count; i++) {
      const hit = hits[from + i]!
      if (i === pairs.length) {
        const gap = document.createTextNode('')
        const mark = document.createElement('mark')
        const label = document.createTextNode('')
        mark.append(label)
        tail.before(gap, mark)
        pairs.push({ gap, mark, label })
      }
      const { gap, label } = pairs[i]!
      const before = value.slice(start, hit.at)
      const match = value.slice(hit.at, hit.end)
      if (gap.data !== before) gap.data = before
      if (label.data !== match) label.data = match
      start = hit.end
    }
    const rest = value.slice(start)
    if (tail.data !== rest) tail.data = rest
  }
}

/** Textareas have no styleable text nodes. Mirror the source by geometry
 * alone; the real field owns selection, keyboard input, undo and clipboard.
 * Keep the focused search input visible by scrolling only its sibling field. */
export function useFindHighlights(field: RefObject<HTMLTextAreaElement>, hits: DocumentHit[], index: number, enabled: boolean) {
  const layerRef = useRef<{ layer: HTMLDivElement; paint: ReturnType<typeof mirror> }>()
  const active = enabled && hits.length > 0
  // Bound DOM size on one-letter queries. Advancing to another hit within
  // this page only changes the active mark, without rebuilding the mirror.
  const from = Math.floor(Math.max(index, 0) / limit) * limit
  useLayoutEffect(() => {
    const el = field.current
    const parent = el?.closest<HTMLElement>('.fl-md-source')
    if (!el || !parent || !active || el.closest('.fl-md-live')) return
    const layer = document.createElement('div')
    layerRef.current = { layer, paint: mirror(layer) }
    layer.setAttribute('aria-hidden', 'true')
    layer.dataset.findHighlights = ''
    const align = () => {
      const style = getComputedStyle(el)
      Object.assign(layer.style, {
        top: el.offsetTop + el.clientTop + 'px', left: el.offsetLeft + el.clientLeft + 'px',
        width: el.clientWidth + 'px', height: el.clientHeight + 'px', padding: style.padding,
        font: style.font, lineHeight: style.lineHeight, letterSpacing: style.letterSpacing,
        tabSize: style.tabSize, wordBreak: style.wordBreak, whiteSpace: style.whiteSpace, overflowWrap: style.overflowWrap,
      })
    }
    const follow = () => { layer.scrollTop = el.scrollTop; layer.scrollLeft = el.scrollLeft }
    parent.append(layer)
    align()
    follow()
    const resize = new ResizeObserver(() => { align(); follow() })
    resize.observe(el)
    el.addEventListener('scroll', follow)
    return () => {
      resize.disconnect()
      el.removeEventListener('scroll', follow)
      layerRef.current = undefined
      layer.remove()
    }
  }, [field, active])
  useLayoutEffect(() => {
    const el = field.current
    const overlay = layerRef.current
    if (!el || !overlay) return
    overlay.paint(el.value, hits, from)
    overlay.layer.scrollTop = el.scrollTop
    overlay.layer.scrollLeft = el.scrollLeft
  }, [field, hits, from])
  useLayoutEffect(() => {
    const el = field.current
    const layer = layerRef.current?.layer
    const selected = layer?.children[index - from]
    if (!el || !layer || !(selected instanceof HTMLElement)) return
    layer.querySelector('[data-current]')?.removeAttribute('data-current')
    selected.dataset.current = ''
    const top = selected.offsetTop
    if (top < el.scrollTop || top + selected.offsetHeight > el.scrollTop + el.clientHeight) {
      el.scrollTop = Math.max(0, top - el.clientHeight / 3)
      layer.scrollTop = el.scrollTop
    }
  }, [field, hits, index, from])
}
