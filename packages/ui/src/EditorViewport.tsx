import { useEffect } from 'react'

/** Only dock while an editor has focus and the soft keyboard shrinks the
 * visual viewport. Don't cover the page on pinch zoom or hardware keyboards. */
export function EditorViewport() {
  useEffect(() => {
    const viewport = window.visualViewport
    if (!viewport) return
    let previous: HTMLElement | null = null
    let raf = 0
    const clear = () => {
      previous?.removeAttribute('data-keyboard')
      previous?.style.removeProperty('--flomo-kb')
      previous?.style.removeProperty('--flomo-work-height')
      previous = null
    }
    const measure = () => {
      raf = 0
      const focus = document.activeElement
      const owner = focus instanceof HTMLTextAreaElement && focus.closest('.fl-md-source,.fl-outline-field')
        ? focus.closest<HTMLElement>('.fl-composer,.fl-memo-edit') : null
      if (previous && owner !== previous) clear()
      if (!owner || viewport.scale !== 1 || window.innerHeight - viewport.height < 100) return clear()
      previous = owner
      owner.dataset.keyboard = 'true'
      owner.style.setProperty('--flomo-kb', Math.max(0, innerHeight - viewport.height - viewport.offsetTop) + 'px')
      owner.style.setProperty('--flomo-work-height', Math.max(140, viewport.height - 102) + 'px')
    }
    const update = () => { if (!raf) raf = requestAnimationFrame(measure) }
    viewport.addEventListener('resize', update)
    viewport.addEventListener('scroll', update)
    document.addEventListener('focusin', update)
    document.addEventListener('focusout', update)
    return () => {
      clear()
      cancelAnimationFrame(raf)
      viewport.removeEventListener('resize', update)
      viewport.removeEventListener('scroll', update)
      document.removeEventListener('focusin', update)
      document.removeEventListener('focusout', update)
    }
  }, [])
  return null
}
