import type { OutlineDocument } from '@flomo/core'

export interface OutlineFrame {
  value: string
  selected: number
  doc: OutlineDocument
}
export interface OutlineStep extends OutlineFrame {
  zoom: number | null
  hide: boolean
  folds: Set<number>
}
export interface TextStep {
  value: string
  start: number
  end: number
  direction: 'backward' | 'forward' | 'none'
}

interface Stacks<T> { undo: T[]; redo: T[] }
interface OutlineHistory extends Stacks<OutlineStep> {
  mode: 'outline'
  frame: OutlineFrame
  seq: number
}
interface MarkdownHistory extends Stacks<TextStep> {
  mode: 'markdown'
  frame: TextStep
}
type History = MarkdownHistory | OutlineHistory

// Budgets in UTF-16 units. Count shared rows conservatively and limit both
// tiny edits and total retained text. Never persist this session data.
const perEditor = 4_000_000
const perSession = 12_000_000
const cost = (item: TextStep | OutlineFrame) => item.value.length +
  ('doc' in item ? item.doc.rows.length * 48 : 0)

function bound(item: History) {
  let size = cost(item.frame)
  for (const step of item.undo) size += cost(step)
  for (const step of item.redo) size += cost(step)
  // Even a document larger than the cache should keep its latest undo while
  // it is actively edited. Such a timeline won't be retained across mounts.
  while (item.undo.length + item.redo.length > 80 || size > perEditor && item.undo.length + item.redo.length > 1) {
    // The farthest states are at the start of each stack.
    const removed = (item.undo.length >= item.redo.length ? item.undo : item.redo).shift()
    if (!removed) break
    size -= cost(removed)
  }
  return size
}

/** One per unlocked EditorDrafts. A new body from another device has no
 * matching timeline, so it cannot be reverted by an old tab's undo. */
export class EditorUndo {
  private readonly records = new Map<string, { item: History; size: number }>()

  resume(slot: string, value: string) {
    const item = this.records.get(slot)?.item
    return item?.frame.value === value ? item : undefined
  }

  remember(slot: string, item: History) {
    this.drop(slot)
    const size = bound(item)
    if (size > perEditor || !item.undo.length && !item.redo.length) return
    this.records.set(slot, { item, size })
    let used = 0
    for (const record of this.records.values()) used += record.size
    for (const [key, record] of this.records) {
      if (used <= perSession && this.records.size <= 24) break
      used -= record.size
      this.drop(key)
    }
  }

  drop(slot: string) { this.records.delete(slot) }
  clear() { this.records.clear() }
}

/** Mirror native changes, grouping contiguous typing and one IME composition.
 * Native history can coalesce several input events into a single undo, so
 * reconcile against the actual value the browser restored. */
export class MarkdownUndo {
  readonly state: MarkdownHistory
  private group?: { type: string; time: number }
  constructor(initial: TextStep, prior?: MarkdownHistory) {
    this.state = { mode: 'markdown', frame: initial, undo: prior?.undo.slice() ?? [], redo: prior?.redo.slice() ?? [] }
  }

  separate() { this.group = undefined }

  record(before: TextStep, after: TextStep, type: string, time: number) {
    if (before.value === after.value) return
    const { frame, undo, redo } = this.state
    if (type === 'historyUndo' || type === 'historyRedo') {
      const back = type === 'historyUndo' ? undo : redo
      const other = back === undo ? redo : undo
      for (let i = back.length - 1; i >= 0; i--) {
        if (back[i]!.value === after.value) { back.length = i; break }
      }
      other.push(before)
      this.separate()
    } else {
      const typing = type === 'insertText' || type === 'deleteContentBackward' || type === 'deleteContentForward'
      const combine = this.group?.type === type && (type === 'insertCompositionText' ||
        typing && before.start === before.end && frame.end === before.start && time - this.group.time < 750)
      if (!combine || !undo.length) undo.push(before)
      this.group = { type, time }
      redo.length = 0
    }
    this.state.frame = after
  }

  move(forward: boolean, now: TextStep) {
    const { undo, redo } = this.state
    const next = (forward ? redo : undo).pop()
    if (!next) return
    const other = forward ? undo : redo
    other.push(now)
    this.state.frame = next
    this.separate()
    return next
  }
}

// Shared by the toolbar and the low-level edit helper. The quick composer
// has no session timeline, so it keeps its built-in browser undo.
export const textareaHistory = new WeakMap<HTMLTextAreaElement, {
  move(forward: boolean): void
  replace(after: TextStep): void
}>()
