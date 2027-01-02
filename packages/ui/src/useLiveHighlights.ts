import { useLayoutEffect, type RefObject } from 'react'
import type { DocumentHit } from './markdown-document.ts'
import { findTextSource, type liveFindRows, type RowMatches } from './live-find.ts'

type Search = ReturnType<typeof liveFindRows>
const skip = [
  '.fl-grip', '.fl-fold', '.fl-code-head', '.fl-alert-head button', '[data-default-title]', '.fl-memo-ref',
  '.fl-task-box', '.fl-image-size', '.fl-inline-math', '.fl-block-preview', '.fl-embed', '[aria-hidden=true]',
].join(',')

/** Relate the rendered text nodes to the original source. A match spanning
 * multiple inline styles can contribute more than one range. The match list
 * and all edits always use source coordinates, never this visual mapping. */
function rangesFor(node: HTMLElement, { row, hits }: RowMatches, current: DocumentHit, add: (range: Range, selected: boolean) => void) {
  const source = findTextSource(row)
  const walker = node.ownerDocument.createTreeWalker(node, NodeFilter.SHOW_TEXT)
  let offset = row.prefix
  let index = 0
  for (let text = walker.nextNode(); text && index < hits.length; text = walker.nextNode()) {
    const label = text.nodeValue
    if (!label || text.parentElement?.closest(skip)) continue
    const at = source.indexOf(label, offset)
    if (at < 0) continue
    offset = at + label.length
    const start = row.start + at
    const end = start + label.length
    while (index < hits.length && hits[index]!.end <= start) index++
    for (let i = index; i < hits.length && hits[i]!.at < end; i++) {
      const hit = hits[i]!
      const range = node.ownerDocument.createRange()
      range.setStart(text, Math.max(0, hit.at - start))
      range.setEnd(text, Math.min(label.length, hit.end - start))
      add(range, hit === current)
    }
  }
}

// CSS highlights do not insert markup into React's tree, change selection or
// affect hit testing. A second editor may have a search open at the same time.
function register(name: string, ranges: Range[]) {
  if (!ranges.length) return
  const registry = CSS.highlights
  const group = registry.get(name) ?? new Highlight()
  for (const range of ranges) group.add(range)
  registry.set(name, group)
  return () => {
    for (const range of ranges) group.delete(range)
    if (!group.size && registry.get(name) === group) registry.delete(name)
  }
}

export function useLiveHighlights(panel: RefObject<HTMLElement>, search: Search, editing: boolean) {
  useLayoutEffect(() => {
    const root = panel.current
    if (!root || !search) return
    const supported = typeof Highlight !== 'undefined' && typeof CSS !== 'undefined' && !!CSS.highlights
    let clear: (() => void) | undefined
    const paint = (reveal: boolean) => {
      clear?.()
      const other: Range[] = []
      const active: Range[] = []
      const marked: HTMLElement[] = []
      let target: HTMLElement | undefined
      for (const node of root.querySelectorAll<HTMLElement>('.fl-md-row[data-line]')) {
        const bucket = search.byLine.get(Number(node.dataset.line))
        if (!bucket) continue
        const selected = bucket.hits.includes(search.current)
        const before = active.length
        if (supported) rangesFor(node, bucket, search.current, (range, selected) => {
          if (selected) active.push(range)
          else other.push(range)
        })
        // A URL, collapsed callout or formula may have no visible matching
        // text. Highlight its row and keep the exact source excerpt in Find.
        if (!supported || (selected && active.length === before)) {
          node.dataset.findRow = selected ? 'current' : 'match'
          marked.push(node)
        }
        if (selected) target ??= node
      }
      const clearOthers = register('flomo-md-matches', other)
      const clearActive = register('flomo-md-current', active)
      clear = () => {
        clearOthers?.()
        clearActive?.()
        for (const node of marked) delete node.dataset.findRow
      }
      if (!reveal || !target || editing) return
      const bounds = root.getBoundingClientRect()
      const rect = active[0]?.getBoundingClientRect() ?? target.getBoundingClientRect()
      if (rect.top < bounds.top || rect.bottom > bounds.bottom) {
        root.scrollTop += rect.top - bounds.top - root.clientHeight / 3
      }
    }
    paint(true)
    // Virtualized rows and asynchronous code coloring replace their text nodes.
    // Reapply ranges without pulling a user back to a match after manual scroll.
    const observer = new MutationObserver(() => paint(false))
    observer.observe(root, { childList: true, subtree: true, characterData: true })
    return () => { observer.disconnect(); clear?.() }
  }, [panel, search, editing])
}
