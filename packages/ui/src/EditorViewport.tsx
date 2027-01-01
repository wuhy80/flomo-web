import { useEffect } from 'react'

/** Only dock while an editor has focus and the soft keyboard shrinks the
 * visual viewport. Don't cover the page on pinch zoom or hardware keyboards. */
export function EditorViewport() {
  useEffect(() => {
    const viewport = window.visualViewport
    if (!viewport) return
    let previous: HTMLElement | null = null
    let spacer: HTMLElement | null = null
    let bar: HTMLElement | null = null
    let outline: HTMLElement | null = null
    let originalPadding = ''
    let plainHeight = 0
    let raf = 0
    const update = () => { if (!raf) raf = requestAnimationFrame(measure) }
    const observer = new ResizeObserver(update)
    const clear = () => {
      observer.disconnect()
      previous?.removeAttribute('data-keyboard')
      previous?.style.removeProperty('--flomo-kb')
      previous?.style.removeProperty('--flomo-work-height')
      previous?.style.removeProperty('--flomo-dock-height')
      if (spacer) spacer.style.paddingBlockEnd = originalPadding
      plainHeight = 0
      previous = spacer = bar = outline = null
    }
    const measure = () => {
      raf = 0
      const focus = document.activeElement
      if (!(focus instanceof HTMLTextAreaElement && focus.closest('.fl-md-source,.fl-outline-field'))) return clear()
      const owner = focus.closest<HTMLElement>('.fl-composer,.fl-memo-edit')
      if (!owner || viewport.scale !== 1 || window.innerHeight - viewport.height < 100) return clear()
      const full = owner.closest<HTMLElement>('.fl-memo[data-writing=true]')
      const space = full ?? owner.closest<HTMLElement>('.fl-column')
      if (owner !== previous || space !== spacer || !!outline !== !!focus.closest('.fl-outline-field')) {
        clear()
        previous = owner
        spacer = space
        originalPadding = spacer?.style.paddingBlockEnd ?? ''
        bar = owner.querySelector('.fl-memo-edit-bar,.fl-composer-bar')
        outline = owner.querySelector('.fl-outline-tools')
        // Avoid removing max-height and resetting the textarea's scrollTop
        // while we wait for the dock's first layout.
        owner.style.setProperty('--flomo-work-height', viewport.height + 'px')
        owner.dataset.keyboard = 'true'
        if (bar) observer.observe(bar)
        if (outline) observer.observe(outline)
      }
      const covered = Math.max(0, innerHeight - viewport.height - viewport.offsetTop)
      owner.style.setProperty('--flomo-kb', covered + 'px')
      const dock = bar?.offsetHeight ?? 0
      const available = viewport.height - dock - (outline?.offsetHeight ?? 0)
      owner.style.setProperty('--flomo-dock-height', dock + 'px')
      owner.style.setProperty('--flomo-work-height', Math.max(64, available - 22) + 'px')
      // Keep the last memo scrollable above the keyboard even though the dock
      // has left normal flow. Full-screen memos own their own scroll area.
      if (spacer) spacer.style.paddingBlockEnd = covered + viewport.height - available + 16 + 'px'
      // The live textarea itself stretches back to the first line. Reveal its
      // clip instead, first in the editor scroller, then in the page scroller.
      const panel = focus.closest<HTMLElement>('.fl-md-live,.fl-outline-body')
      const active = panel ? focus.closest<HTMLElement>('.fl-md-clip,.fl-outline-field') ?? focus : focus
      const reveal = (node: HTMLElement, top: number, bottom: number) => {
        const box = node.getBoundingClientRect()
        if (box.height > bottom - top) return 0
        return box.bottom > bottom ? box.bottom - bottom : Math.min(0, box.top - top)
      }
      if (panel) {
        const box = panel.getBoundingClientRect()
        panel.scrollTop += reveal(active, box.top, box.bottom)
        plainHeight = 0
      } else if (focus.clientHeight !== plainHeight) {
        plainHeight = focus.clientHeight
        // The keyboard can shorten the source pane without producing an input
        // event. Keep the end of the text visible as the author resumes typing.
        if (focus.selectionStart === focus.value.length) focus.scrollTop = focus.scrollHeight
      }
      const root = full ?? owner.closest<HTMLElement>('.fl-root')
      if (root) root.scrollTop += reveal(panel ?? focus, viewport.offsetTop + 8, viewport.offsetTop + available - 8)
    }
    viewport.addEventListener('resize', update)
    viewport.addEventListener('scroll', update)
    const input = () => { if (previous) update() }
    document.addEventListener('input', input)
    document.addEventListener('focusin', update)
    document.addEventListener('focusout', update)
    return () => {
      clear()
      cancelAnimationFrame(raf)
      viewport.removeEventListener('resize', update)
      viewport.removeEventListener('scroll', update)
      document.removeEventListener('input', input)
      document.removeEventListener('focusin', update)
      document.removeEventListener('focusout', update)
    }
  }, [])
  return null
}
