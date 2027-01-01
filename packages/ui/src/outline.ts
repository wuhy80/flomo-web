/**
 * The chapters of a note, for the outline shown beside it.
 *
 * Reading a long note is mostly finding one's place in it: which section is
 * on screen, how much is left, how to get back to the one two screens up.
 * An outline answers all three at a glance, which is why the editor has one.
 * These are the parts of it that know nothing about the editor.
 *
 * @module @flomo/ui/outline
 */

import { headingLabel, parseBlocks } from '@flomo/core'
import type { Block } from '@flomo/core'

/** One heading of a note, as the outline lists it. */
export interface OutlineHeading {
  /** The heading as a reader sees it, markup resolved: `**Bold**` is `Bold`. */
  title: string
  /** 1 to 6. */
  level: number
  /** Zero-based source line the heading is on. */
  line: number
}

/**
 * Every heading of a note, in order — the ones the note renders as headings,
 * no more: a `#` inside a code sample is a line of the sample.
 *
 * Read with the parser `MarkdownBody` renders by and labelled the way it
 * labels them (`data-heading`), so an entry finds its element on the page.
 * @param content - the note's Markdown source.
 * @returns the headings; short when the note has few, empty for a note with none.
 */
export function outlineOf(content: string): OutlineHeading[] {
  const starts = new Map<Block, number>()
  const out: OutlineHeading[] = []
  for (const block of parseBlocks(content, starts)) {
    if (block.type !== 'heading') continue
    const title = headingLabel(block.text)
    if (title) out.push({ title, level: block.level, line: starts.get(block) ?? 0 })
  }
  return out
}

/**
 * Whether a note is long enough to be worth an outline.
 *
 * Two headings make a structure; one is a title. The outline would otherwise
 * appear under most short notes, where it is only clutter.
 * @param headings - as {@link outlineOf} returns.
 */
export function needsOutline(headings: readonly OutlineHeading[]): boolean {
  return headings.length >= 2
}

/** Index of the last heading at or above a source line, or -1 in the preamble. */
export function sectionAt(headings: readonly OutlineHeading[], line: number) {
  let left = 0, right = headings.length
  while (left < right) {
    const mid = (left + right) >>> 1
    if (headings[mid]!.line <= line) left = mid + 1
    else right = mid
  }
  return left - 1
}

const lengthOf = (text: string) => text.replace(/\s+/g, '').length

/** A caret is only a hint. Accept a single insertion or deletion when both
 * surrounding strings agree. Replacements and undo can move it anywhere. */
export function characterCount(text: string, previous?: { text: string; count: number }, caret?: number) {
  if (previous && caret !== undefined && text.length > 4000) {
    const delta = text.length - previous.text.length
    const from = caret - Math.max(0, delta)
    const oldEnd = caret - delta
    if (delta && from >= 0 && caret <= text.length &&
        text.startsWith(previous.text.slice(0, from)) && text.endsWith(previous.text.slice(oldEnd))) {
      return previous.count + (delta > 0 ? lengthOf(text.slice(from, caret)) : -lengthOf(previous.text.slice(from, oldEnd)))
    }
  }
  return lengthOf(text)
}

/** Rough reading time, at the pace of about four hundred characters a minute. */
export function readingMinutes(content: string): number {
  return minutesForCount(lengthOf(content))
}

export function minutesForCount(count: number): number {
  return Math.max(1, Math.round(count / 400))
}
