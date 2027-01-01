/**
 * One note, laid out for reading: the text on the right, its chapters on the
 * left, the one on screen highlighted.
 *
 * The feed shows a note at the width of the feed, which is right for a note of
 * three lines and wrong for one of three hundred. This is where a long note is
 * read: with the outline the editor has, because finding one's place matters
 * as much when reading as when writing — which section is on screen, how to
 * get back to the one two screens up.
 *
 * @module @flomo/ui/ReadingView
 */

import { createContext, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ReactElement, ReactNode } from 'react'

import { Outline } from './Outline.tsx'
import { needsOutline, outlineOf, sectionAt } from './outline.ts'
import type { OutlineHeading } from './outline.ts'

/** How far below the top edge a heading counts as reached, in px. */
const REACH = 96

interface EditorOutline {
  headings: OutlineHeading[]
  current: number
  jump: (index: number) => void
}

export const ReadingEditor = createContext<((editor?: EditorOutline) => void) | undefined>(undefined)

export interface ReadingViewProps {
  /** The note's Markdown source, for its headings. */
  content: string
  /** The note itself, rendered by the caller: the reading page only lays out. */
  children: ReactNode
  /** Everything after the note — links to it, notes linking to it. */
  after?: ReactNode
}

/**
 * Find the heading elements of a rendered note, by the titles the outline lists.
 *
 * Both the note (`MarkdownBody`) and the outline (`outlineOf`) label a heading
 * with the same `headingLabel`, so a title finds its element; repeated titles
 * are matched in document order. A heading the note merely quotes or embeds is
 * not one of its chapters, and a dialog on the card — the export, with its own
 * copy of the note — is not on the page at all; those are passed over.
 */
function headingElements(root: HTMLElement, headings: readonly OutlineHeading[]): (HTMLElement | null)[] {
  const nodes = [...root.querySelectorAll<HTMLElement>('.fl-md-h[data-heading], .fl-outline-caption[data-heading]')]
    .filter(node => !node.closest('.fl-embed, .fl-quote, dialog'))
  const byTitle = new Map<string, HTMLElement[]>()
  for (const node of nodes.reverse()) {
    const title = node.dataset.heading!
    const matches = byTitle.get(title)
    if (matches) matches.push(node)
    else byTitle.set(title, [node])
  }
  return headings.map(h => byTitle.get(h.title)?.pop() ?? null)
}

/**
 * What scrolls the note.
 *
 * The nearest ancestor that actually scrolls: the app root where the app fills
 * the viewport (the window never moves there), a host's own pane when the app
 * is embedded in one, and the window when no ancestor scrolls. It is also what
 * the sticky outline sticks to, so measuring against it keeps the two in step.
 * @param note - an element on the page.
 * @returns the scroll port's top edge, how far down it is, and a way to move it.
 */
export function pageScroller(note: HTMLElement) {
  let root: HTMLElement | null = null
  for (let node = note.parentElement; node && root === null; node = node.parentElement) {
    const { overflowY } = getComputedStyle(node)
    if ((overflowY === 'auto' || overflowY === 'scroll') && node.scrollHeight > node.clientHeight) root = node
  }
  return {
    get edge(): number {
      return root ? root.getBoundingClientRect().top : 0
    },
    get down(): number {
      return root ? root.scrollTop : window.scrollY
    },
    scrollTo(top: number, behavior: ScrollBehavior): void {
      if (root) root.scrollTo({ top, behavior })
      else window.scrollTo({ top, behavior })
    },
  }
}

export function ReadingView({ content, children, after }: ReadingViewProps): ReactElement {
  const [editor, setEditor] = useState<EditorOutline>()
  const saved = useMemo(() => outlineOf(content), [content])
  const headings = editor?.headings ?? saved
  const elements = useRef<(HTMLElement | null)[]>([])
  const show = needsOutline(headings)
  const body = useRef<HTMLDivElement>(null)
  const panel = useRef<HTMLElement>(null)
  const [current, setCurrent] = useState(-1)
  // The chapter just jumped to, or -1: it stays the current one until the
  // reader scrolls for themselves.
  const pinned = useRef(-1)

  // Which section is on screen. Read from the heading elements themselves,
  // because it is the page — not the card — that scrolls here.
  useLayoutEffect(() => {
    const root = body.current
    if (!show || !root || editor) return
    const resumed = root.querySelector<HTMLElement>('[data-resume-line]')
    const line = Number(resumed?.dataset.resumeLine)
    pinned.current = sectionAt(headings, line)
    if (resumed) delete resumed.dataset.resumeLine
    let frame = 0
    let dirty = true
    let positions: { el: HTMLElement; index: number }[] = []
    const measure = () => {
      frame = 0
      if (dirty) {
        elements.current = headingElements(root, headings)
        positions = elements.current.flatMap((el, index) => el ? [{ el, index }] : [])
        dirty = false
      }
      const edge = pageScroller(root).edge
      let lo = 0, hi = positions.length
      while (lo < hi) {
        const mid = (lo + hi) >>> 1
        if (positions[mid]!.el.getBoundingClientRect().top <= edge + REACH) lo = mid + 1
        else hi = mid
      }
      const reached = positions[lo - 1]?.index ?? -1
      // A chapter near the end cannot always be brought up to the top — the
      // page runs out of scroll first — so the one jumped to is kept rather
      // than the one that happens to sit at the top when the page stops.
      setCurrent(pinned.current >= 0 ? pinned.current : reached)
    }
    const track = () => { if (!frame) frame = requestAnimationFrame(measure) }
    const unpin = () => {
      if (pinned.current < 0) return
      pinned.current = -1
      track()
    }
    measure()
    // The card swaps its body for the editor and back while the note is edited
    // in place: the headings go and come, and the highlight is to follow.
    const changes = new MutationObserver(() => { dirty = true; track() })
    changes.observe(root, { childList: true, subtree: true })
    // Captured, because the scroll that matters is an element's — the app
    // root's, or a host pane's — and an element's scroll event does not bubble.
    // The rest are how one scrolls for oneself: a wheel, a finger, a key, or
    // the scrollbar. Captured too, and removed the same way, or they would
    // outlive the view.
    const listen = { capture: true, passive: true } as AddEventListenerOptions
    const capture = { capture: true }
    window.addEventListener('scroll', track, listen)
    window.addEventListener('resize', track)
    window.addEventListener('wheel', unpin, listen)
    window.addEventListener('touchmove', unpin, listen)
    window.addEventListener('keydown', unpin, capture)
    window.addEventListener('pointerdown', unpin, capture)
    return () => {
      changes.disconnect()
      cancelAnimationFrame(frame)
      elements.current = []
      window.removeEventListener('scroll', track, capture)
      window.removeEventListener('resize', track)
      window.removeEventListener('wheel', unpin, capture)
      window.removeEventListener('touchmove', unpin, capture)
      window.removeEventListener('keydown', unpin, capture)
      window.removeEventListener('pointerdown', unpin, capture)
    }
  }, [show, headings, editor])

  // Keep the highlighted entry in view in a list longer than its strip.
  useLayoutEffect(() => {
    const nav = panel.current
    const button = nav?.querySelector<HTMLElement>('[aria-current=true]')
    if (!nav || !button || !nav.clientHeight) return
    const { top, bottom, left, right } = button.getBoundingClientRect()
    const box = nav.getBoundingClientRect()
    if (top < box.top) nav.scrollTop += top - box.top
    else if (bottom > box.bottom) nav.scrollTop += bottom - box.bottom
    if (left < box.left) nav.scrollLeft += left - box.left
    else if (right > box.right) nav.scrollLeft += right - box.right
  }, [current, show, editor?.current])

  const jump = (index: number) => {
    const root = body.current
    const element = elements.current[index]
    if (!root || !element) return
    const page = pageScroller(root)
    // Land a little above where "reached" is measured, so the heading is
    // highlighted the moment it arrives rather than a few pixels later.
    const top = page.down + element.getBoundingClientRect().top - page.edge - REACH + 8
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    pinned.current = index
    setCurrent(index)
    page.scrollTo(top, reduced ? 'auto' : 'smooth')
  }

  return (
    /* The note and what follows it are laid out separately, so the outline
       stays with the note: it is the note's, not the page's. */
    <div className="fl-reading" data-outline={show || undefined}>
      <div className="fl-reading-note">
        {show && (
          <Outline
            ref={panel}
            className="fl-reading-outline"
            headings={headings}
            current={editor?.current ?? current}
            onJump={editor?.jump ?? jump}
          />
        )}
        <div ref={body} className="fl-reading-body"><ReadingEditor.Provider value={setEditor}>{children}</ReadingEditor.Provider></div>
      </div>
      {after ? <div className="fl-reading-after">{after}</div> : null}
    </div>
  )
}
