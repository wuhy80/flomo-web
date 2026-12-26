import type { CacheArea, FlomoVault, Memo } from '@flomo/core'
import { diaryDayOf, diaryFor, diaryTagOf } from './views.ts'

export type EditorModeName = NonNullable<Memo['editorMode']>

export interface EditorDraft {
  value: string
  editorMode?: EditorModeName
  /** The version the author started from. Never auto-replace a different version. */
  base: string
  submitted?: { id: string; content: string }
}

export const DIARY_SAVE_MS = 2000

/** A day's primary memo shares its mode with the diary editor, even before its first save. */
export function memoModeSlot(memo: Memo, memos: readonly Memo[]) {
  for (const tag of memo.tags) {
    const day = diaryDayOf(tag)
    if (day && diaryFor(memos, tag)?.id === memo.id) return 'diary:' + day
  }
  return 'memo:' + memo.id
}

export function memoEditorMode(memo: Memo, memos: readonly Memo[], drafts?: EditorDrafts): EditorModeName {
  if (memo.editorMode === 'markdown' || memo.editorMode === 'outline') return memo.editorMode
  return drafts?.outlineMode(memoModeSlot(memo, memos)) ? 'outline' : 'markdown'
}

// Capture slots rotate on submit. The next blank box keeps its own last choice.
function modeKey(slot: string) {
  return 'outline-mode:' + (slot.startsWith('capture:') ? 'capture' : slot)
}

/** An empty day can still have its date tag in the editor. */
export function emptyDiary(slot: string, text: string): boolean {
  const body = text.trim()
  return !body || (slot.startsWith('diary:') && body === `#${diaryTagOf(slot.slice('diary:'.length))}`)
}

/** One unlocked session owns the in-memory drafts and the timers across view changes. */
export class EditorDrafts {
  private readonly entries = new Map<string, EditorDraft>()
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>()
  private readonly stored = new Map<string, string>()
  private readonly area?: CacheArea
  private readonly prefix: string
  private vault?: Pick<FlomoVault, 'sealDraft' | 'openDraft'>
  private capture = 'capture'

  get captureSlot(): string {
    return this.capture
  }

  constructor(area: CacheArea | undefined, scope: string) {
    this.area = area
    this.prefix = `flomo-sim:draft:v1:${encodeURIComponent(scope)}:`
  }

  async load(vault: Pick<FlomoVault, 'sealDraft' | 'openDraft'>, memos: readonly Memo[]): Promise<void> {
    this.close()
    this.vault = vault
    if (!this.area) return
    for (const key of this.area.keys()) {
      if (!key.startsWith(this.prefix)) continue
      const data = this.area.getItem(key)
      if (!data) continue
      const slot = key.slice(this.prefix.length)
      try {
        const draft: EditorDraft = JSON.parse(await vault.openDraft(key, data))
        if (this.vault !== vault) return
        if (typeof draft.value !== 'string' || typeof draft.base !== 'string') continue
        this.stored.set(slot, data)
        if (draft.submitted && memos.some((memo) =>
          memo.id === draft.submitted?.id && memo.content === draft.submitted.content
        )) {
          this.discard(slot)
          continue
        }
        let base = draft.base
        if (slot.startsWith('diary:')) {
          const tag = diaryTagOf(slot.slice('diary:'.length))
          const day = diaryFor(memos, tag)
          if (day?.content === draft.value) {
            this.discard(slot)
            continue
          }
          // The sidebar creates a tag-only memo. A reload can beat that first write.
          if (!day && base === `#${tag}`) base = ''
        }
        // An interrupted submit can be recovered even after closing the tab.
        const { editorMode } = draft
        this.entries.set(slot, { value: draft.value, base,
          ...(editorMode === 'markdown' || editorMode === 'outline' ? { editorMode } : {}) })
      } catch {
        // A corrupt backup or an old vault's ciphertext must never prevent unlocking.
      }
    }
    this.capture = this.nextCapture() ?? 'capture'
  }

  private nextCapture(): string | undefined {
    for (const [slot, draft] of this.entries) {
      if (!draft.submitted && (slot === 'capture' || slot.startsWith('capture:'))) return slot
    }
    return undefined
  }

  get(slot: string): EditorDraft | undefined {
    return this.entries.get(slot)
  }

  diaryDays(): string[] {
    return [...this.entries.keys()].filter((key) => key.startsWith('diary:')).map((key) => key.slice(6))
  }

  outlineMode(slot: string): boolean {
    // Older versions stored just one setting for all diary dates. Keep it as a
    // read-only default until a day has its own choice, including explicit false.
    const fallback = slot.startsWith('diary:') && this.preference<boolean>('outline-mode', false) === true
    return this.preference(modeKey(slot), fallback) === true
  }

  rememberMode(slot: string, outline: boolean): Promise<boolean> {
    return this.savePreference(modeKey(slot), outline)
  }

  /** Templates and folded paths share the encrypted local store, never the submit queue. */
  preference<T>(name: string, fallback: T): T {
    const stored = this.get('pref:' + name)
    if (!stored) return fallback
    try {
      return JSON.parse(stored.value) as T
    } catch {
      return fallback
    }
  }

  savePreference(name: string, value: unknown): Promise<boolean> {
    const slot = 'pref:' + name
    if (value === null) {
      this.discard(slot)
      return Promise.resolve(true)
    }
    return this.put(slot, { value: JSON.stringify(value), base: '' })
  }

  /** Encryption can finish out of order. Only the latest revision may touch storage. */
  async put(slot: string, draft: EditorDraft): Promise<boolean> {
    this.cancel(slot)
    this.entries.set(slot, draft)
    const key = this.prefix + slot
    if (!this.area || !this.vault) return false
    try {
      const data = await this.vault.sealDraft(key, JSON.stringify(draft))
      if (this.get(slot) !== draft) return false
      this.area.setItem(key, data)
      if (this.area.getItem(key) !== data) return false
      this.stored.set(slot, data)
      return true
    } catch {
      return false
    }
  }

  schedule(slot: string, save: () => void): void {
    this.cancel(slot)
    this.timers.set(slot, setTimeout(() => {
      this.timers.delete(slot)
      save()
    }, DIARY_SAVE_MS))
  }

  cancel(slot: string): void {
    clearTimeout(this.timers.get(slot))
    this.timers.delete(slot)
  }

  /** Keep the encrypted backup until the server has acknowledged this revision. */
  submitted(slot: string, id: string, content: string): void {
    const draft = this.get(slot)
    if (!draft) return
    void this.put(slot, { ...draft, submitted: { id, content } })
    // Typing the next note must not overwrite a note still awaiting its first PUT.
    if (slot === this.capture) this.capture = this.nextCapture() ?? `capture:${id}`
  }

  saved(): void {
    for (const [slot, draft] of this.entries) {
      if (draft.submitted) this.discard(slot)
    }
  }

  discard(slot: string): void {
    this.cancel(slot)
    this.entries.delete(slot)
    const key = this.prefix + slot
    // Don't remove a newer draft written by a second tab.
    if (this.area && this.area.getItem(key) === this.stored.get(slot)) this.area.removeItem(key)
    this.stored.delete(slot)
  }

  close(): void {
    for (const slot of this.timers.keys()) this.cancel(slot)
    this.entries.clear()
    this.stored.clear()
    this.capture = 'capture'
    this.vault = undefined
  }

  clear(): void {
    this.close()
    if (!this.area) return
    for (const key of this.area.keys()) if (key.startsWith(this.prefix)) this.area.removeItem(key)
  }
}
