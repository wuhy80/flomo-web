/**
 * A table of contents: the note's headings, one highlighted, click to go there.
 *
 * Only the listing lives here. Which entry is current, and what clicking one
 * does, belong to whoever shows it — the editor moves the caret, the reading
 * page scrolls the page — so both can share exactly this markup and style.
 *
 * @module @flomo/ui/Outline
 */

import { forwardRef } from 'react'
import type { ReactElement, Ref } from 'react'

import type { OutlineHeading } from './outline.ts'

export interface OutlineProps {
  headings: readonly OutlineHeading[]
  /** Index into `headings` of the section on screen, or -1 above the first. */
  current: number
  /** Jump to the heading at this index. */
  onJump: (index: number) => void
  /** How the list is announced to assistive technology. */
  label?: string
  /** Extra class names for the host's layout, as `fl-directory` in the editor. */
  className?: string
}

/**
 * The outline.
 * @param props - the headings, the current one, and where a click goes.
 * @param ref - the `<nav>`, for a host that scrolls the current entry into view.
 * @returns the list, or nothing for a note without headings.
 */
export const Outline = forwardRef<HTMLElement, OutlineProps>(function Outline(
  { headings, current, onJump, label = '章节目录', className = '' }, ref: Ref<HTMLElement>,
): ReactElement | null {
  if (headings.length === 0) return null
  return (
    <nav ref={ref} className={`fl-toc${className ? ' ' + className : ''}`} aria-label={label}>
      {headings.map((heading, index) => (
        <button
          key={heading.line}
          type="button"
          title={heading.title}
          aria-current={current === index}
          data-level={heading.level}
          onClick={() => onJump(index)}
        >
          {heading.title.slice(0, 80)}
        </button>
      ))}
    </nav>
  )
})
