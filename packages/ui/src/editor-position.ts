import type { EditorDrafts } from './editor-drafts.ts'
import { markdownScroller } from './MarkdownLive.tsx'
import { pageScroller } from './ReadingView.tsx'

interface Position { caret: number; scroll: number; offset?: number; context: string }
const context = (value: string, caret: number) => value.slice(Math.max(0, caret - 12), caret + 12)

export function lastPosition(drafts: EditorDrafts | undefined, slot: string, value: string) {
  const saved = drafts?.preference<Position | null>('markdown:' + slot, null)
  return saved && context(value, saved.caret) === saved.context ? saved : undefined
}

export function rememberPosition(field: HTMLTextAreaElement, drafts: EditorDrafts | undefined, slot: string) {
  const caret = field.selectionEnd
  const panel = markdownScroller(field)
  const clip = field.closest<HTMLElement>('.fl-md-clip[data-active=true]')
  const offset = clip ? clip.offsetTop - panel.scrollTop : undefined
  void drafts?.savePreference('markdown:' + slot, {
    caret, scroll: panel.scrollTop, offset, context: context(field.value, caret),
  })
}

// Prefer the visible row if the writer scrolled away from the caret.
export function readingAnchor(field: HTMLTextAreaElement) {
  const panel = markdownScroller(field)
  const box = panel.getBoundingClientRect()
  const edge = Math.max(box.top, 0)
  const clip = panel.querySelector<HTMLElement>('.fl-md-clip[data-active=true]')
  const rect = clip?.getBoundingClientRect()
  if (clip && rect && rect.bottom > edge && rect.top < box.bottom) {
    return { line: Number(clip.dataset.line), top: rect.top }
  }
  for (const row of panel.children) {
    if (!(row instanceof HTMLElement) || !row.dataset.line || row.dataset.active === 'false') continue
    const rect = row.getBoundingClientRect()
    if (rect.bottom <= edge + 4) continue
    // A run can be taller than the viewport. Restore the actual visible
    // paragraph inside it, even if the caret is several chapters away.
    if (row.classList.contains('fl-md-run')) {
      for (const child of row.children) {
        if (!(child instanceof HTMLElement) || !child.dataset.line) continue
        const box = child.getBoundingClientRect()
        if (box.bottom > edge + 4) return { line: Number(child.dataset.line), top: box.top }
      }
    }
    return { line: Number(row.dataset.line), top: rect.top }
  }
  return { line: field.value.slice(0, field.selectionEnd).split('\n').length - 1, top: edge + 24 }
}

export function restoreReading(root: HTMLElement, anchor: { line: number; top: number }) {
  const blocks = root.querySelectorAll<HTMLElement>('[data-source-line]')
  let target = blocks[0]
  for (const block of blocks) {
    if (Number(block.dataset.sourceLine) > anchor.line) break
    if (!block.closest('.fl-embed, dialog')) target = block
  }
  if (!target) return
  // Consecutive source lines share one rendered paragraph. Measure the
  // actual line, including inline formatting and soft wraps.
  let top = target.getBoundingClientRect().top
  let remaining = anchor.line - Number(target.dataset.sourceLine)
  if (remaining > 0 && target.matches('p')) {
    const walker = document.createTreeWalker(target, NodeFilter.SHOW_TEXT)
    while (remaining > 0 && walker.nextNode()) {
      const node = walker.currentNode
      const text = node.textContent ?? ''
      for (let i = 0; i < text.length; i++) {
        if (text[i] !== '\n' || --remaining > 0) continue
        const range = document.createRange()
        range.setStart(node, i + 1)
        range.collapse(true)
        const line = range.getBoundingClientRect()
        if (line.height) top = line.top
        break
      }
    }
  }
  root.dataset.resumeLine = String(anchor.line)
  const page = pageScroller(target)
  const y = Math.max(page.edge + 48, Math.min(anchor.top, window.innerHeight * 0.65))
  page.scrollTo(page.down + top - y, 'instant')
}
