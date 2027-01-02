import { isInsideFence, parseTags, tagKey } from '@flomo/core'
import type { CacheArea, FlomoVault, Memo } from '@flomo/core'
import { localDatabase, clearLocal } from './local-ciphertext.ts'
import { EditorUndo } from './editor-undo.ts'
import { HistoryArchive, archiveBudget, versionLimit, type HistoryChange, type VersionInfo } from './history-archive.ts'
import { diaryDayOf, diaryFor, diaryTagOf } from './views.ts'

export type EditorModeName = NonNullable<Memo['editorMode']>

export interface EditorDraft {
  value: string
  editorMode?: EditorModeName
  /** Only drafts explicitly moved out of the composer have a save date. */
  savedAt?: number
  /** The version the author started from. Never auto-replace a different version. */
  base: string
  submitted?: { id: string; content: string }
}

export const SAVED_DRAFT_LIMIT = 7
export interface SavedDraft extends EditorDraft { slot: string; savedAt: number }
const savedPrefix = 'saved:'

function validSaveTime(time: unknown): time is number {
  return typeof time === 'number' && Number.isFinite(new Date(time).getTime())
}

export const DIARY_SAVE_MS = 2000

/** How long after the last keystroke the editor's encrypted backup is written. */
export const BACKUP_PAUSE_MS = 400

/** Save and history comparison must use the same day tag. In an unfinished
 * code block a trailing tag would be code, so put it first in that case. */
export function diaryContent(content: string, tag: string) {
  if (parseTags(content).some(t => tagKey(t) === tagKey(tag))) return content
  return isInsideFence(content, content.length) ? `#${tag}\n${content}` : `${content}\n#${tag}`
}

export interface Revision { id: string; time: number; text: string }
const historySlot = 'pref:history'
const historyBudget = 600000
const bytes = (text: string) => new TextEncoder().encode(text).length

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
  readonly undo = new EditorUndo()
  private readonly entries = new Map<string, EditorDraft>()
  // A second edit can start while the preceding Ctrl+S is still uploading.
  // Discarding that edit must restore the unacknowledged save, not erase it.
  private readonly pending = new Map<string, EditorDraft>()
  private readonly timers = new Map<string, { timer: ReturnType<typeof setTimeout>; save: () => void }>()
  /** Backups waiting for typing to pause, one per slot. */
  private readonly backups = new Map<string, { timer: ReturnType<typeof setTimeout>; done?: (ok: boolean) => void }>()
  /** The newest write asked for per slot. Encryption finishes out of order, so a write checks its number before it lands. */
  private readonly writes = new Map<string, number>()
  private readonly stored = new Map<string, string>()
  private readonly area?: CacheArea
  private readonly prefix: string
  private vault?: Pick<FlomoVault, 'sealDraft' | 'openDraft'>
  private capture = 'capture'
  private savedList: readonly SavedDraft[] = []
  private archive?: HistoryArchive
  private selectedHistory?: string
  private historyQueue: Promise<boolean> = Promise.resolve(true)
  private channel?: BroadcastChannel
  private listeners = new Set<() => void>()
  private generation = 0
  private staleSlots = new Set<string>()
  historyWarning = ''
  tabNotice = ''
  onRemoteSave?: () => void
  onEditorInput?: () => void
  lastEditAt = 0
  private readonly editStarts = new Map<string, number>()
  /** The current commit only. A cancelled edit must not shorten another note's delay. */
  firstEditAt = 0

  savedDrafts = () => this.savedList

  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  private emit() { for (const fn of this.listeners) fn() }

  notifySaved() { this.channel?.postMessage('saved') }

  dismissNotice() { this.tabNotice = ''; this.emit() }

  private onStorage = (event: StorageEvent) => {
    if (event.key === this.prefix + historySlot) void this.refreshHistory()
    else if (event.key?.startsWith(this.prefix)) {
      const slot = event.key.slice(this.prefix.length)
      if (slot.startsWith(savedPrefix)) void this.refreshSavedDraft(slot)
      else if (this.timers.has(slot)) this.changedElsewhere(slot)
    }
  }

  /**
   * The page may be about to go away — hidden, closed, navigated from — and a
   * paused backup is only in memory until then. `pagehide` and a hidden
   * `visibilitychange` are the last moments that still run script reliably.
   */
  private onLeaving = (event: Event): void => {
    if (event.type === 'pagehide' || document.visibilityState === 'hidden') this.flushEditors()
  }

  private changedElsewhere(slot: string) {
    if (slot.startsWith('pref:') || !this.area) return false
    if (!this.staleSlots.has(slot) && this.area.getItem(this.prefix + slot) === (this.stored.get(slot) ?? null)) return false
    this.cancel(slot)
    this.staleSlots.add(slot)
    this.tabNotice = '同一草稿已在其他标签页更改。本页内容暂留在页面中，请复制保留后再刷新。'
    this.emit()
    return true
  }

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
    if (typeof window !== 'undefined') {
      window.addEventListener('storage', this.onStorage)
      window.addEventListener('pagehide', this.onLeaving)
      document.addEventListener('visibilitychange', this.onLeaving)
      if (typeof window.BroadcastChannel === 'function') {
        this.channel = new BroadcastChannel(this.prefix)
        this.channel.onmessage = ({ data }) => {
          if (data === 'history' && this.selectedHistory) return void this.refreshHistory()
          if (data !== 'saved' || this.staleSlots.size) return
          if (this.onRemoteSave) return this.onRemoteSave()
          this.tabNotice = '其他标签页已同步新内容。请先保存当前改动，再刷新查看。'
          this.emit()
        }
      }
    }
    const generation = this.generation
    for (const key of this.area?.keys() ?? []) {
      if (!key.startsWith(this.prefix)) continue
      const data = this.area?.getItem(key)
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
          ...(slot.startsWith(savedPrefix) && validSaveTime(draft.savedAt) ? { savedAt: draft.savedAt } : {}),
          ...(editorMode === 'markdown' || editorMode === 'outline' ? { editorMode } : {}) })
      } catch {
        // A corrupt backup or an old vault's ciphertext must never prevent unlocking.
      }
    }
    this.capture = this.nextCapture() ?? 'capture'
    this.updateSavedList()
    const db = await localDatabase()
    if (!db || generation !== this.generation) return
    this.archive = new HistoryArchive(db, this.prefix, vault)
    const entries = this.revisions()
    if (entries.length) {
      if (await this.archiveAction({ kind: 'migrate', entries }) && generation === this.generation) this.discard(historySlot)
    } else await this.refreshHistory()
  }

  /** Never evict the recovery copy of a note still waiting for its first sync. */
  private updateSavedList() {
    const list: SavedDraft[] = []
    for (const [slot, draft] of this.entries) {
      if (slot.startsWith(savedPrefix) && draft.savedAt !== undefined && this.stored.has(slot)) {
        list.push({ ...draft, savedAt: draft.savedAt, slot })
      }
    }
    list.sort((a, b) => b.savedAt - a.savedAt || b.slot.localeCompare(a.slot))
    for (const old of list.splice(SAVED_DRAFT_LIMIT)) if (!old.submitted) this.discard(old.slot)
    this.savedList = list
    this.emit()
  }

  private async refreshSavedDraft(slot: string) {
    const { area, vault, generation } = this
    if (!area || !vault) return
    // Whatever this tab still had in flight for the slot predates the other tab's copy.
    this.writes.delete(slot)
    const key = this.prefix + slot
    const data = area.getItem(key)
    if (data === null) {
      this.discard(slot)
    } else {
      try {
        const draft: EditorDraft = JSON.parse(await vault.openDraft(key, data))
        if (generation !== this.generation || area.getItem(key) !== data ||
          typeof draft.value !== 'string' || !validSaveTime(draft.savedAt)) return
        // Another tab owns this upload. Only its save may clear the backup.
        if (draft.submitted) {
          this.entries.delete(slot)
          this.stored.delete(slot)
        } else {
          this.entries.set(slot, draft)
          this.stored.set(slot, data)
        }
      } catch { return }
    }
    this.updateSavedList()
  }

  /** Only move the text once the encrypted copy has been verified. A keystroke
   * during encryption must never disappear when the older write completes. */
  private async moveDraft(slot: string, target: string, savedAt?: number) {
    const source = this.get(slot)
    if (!source?.value.trim() || source.submitted || this.get(target) || this.changedElsewhere(slot)) return false
    const copy = { value: source.value, editorMode: source.editorMode, base: '', savedAt }
    const unchanged = () => this.get(slot) === source && !this.changedElsewhere(slot)
    if (!await this.put(target, copy, unchanged)) {
      if (this.get(target) === copy) this.discard(target)
      return false
    }
    this.discard(slot)
    this.updateSavedList()
    return true
  }

  async saveCapture(slot: string) {
    if (slot !== this.capture) return false
    const savedAt = Math.max(Date.now(), (this.savedList[0]?.savedAt ?? 0) + 1)
    return this.moveDraft(slot, savedPrefix + crypto.randomUUID(), savedAt)
  }

  async resumeDraft(slot: string) {
    if (!this.savedList.some(item => item.slot === slot)) return false
    return this.moveDraft(slot, this.capture)
  }

  deleteDraft(slot: string) {
    if (!this.savedList.some(item => item.slot === slot && !item.submitted) || this.changedElsewhere(slot)) return false
    this.discard(slot)
    this.updateSavedList()
    return true
  }

  convertDraft(slot: string, add: (value: string, mode?: EditorModeName) => Memo | void) {
    const draft = this.get(slot)
    if (!this.savedList.some(item => item.slot === slot) || !draft || draft.submitted || this.changedElsewhere(slot)) return
    const memo = add(draft.value, draft.editorMode)
    if (!memo) return
    this.submitted(slot, memo.id, memo.content)
    this.updateSavedList()
    return memo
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

  /** A batch edit must also leave untouched a draft that appeared in another
   * tab since unlocking. Checking for one never opens or replaces its contents. */
  hasDraft(slot: string) {
    return this.entries.has(slot) || this.staleSlots.has(slot) || this.area?.getItem(this.prefix + slot) != null
  }

  /** Include unfinished input before its backup timer and encrypted drafts
   * that haven't been opened yet, e.g. at the lock screen. Ignore settings. */
  hasLocalDrafts() {
    const isDraft = (slot: string) => !slot.startsWith('pref:')
    for (const [slot, item] of this.entries) {
      if (isDraft(slot) && !item.submitted && (item.value.trim() || item.base)) return true
    }
    return (this.area?.keys() ?? []).some(key => key.startsWith(this.prefix) && isDraft(key.slice(this.prefix.length)))
  }

  mergeDrafts() {
    return [...this.entries].filter(([slot, draft]) => slot.startsWith('merge:') && !draft.submitted)
  }

  private setEntry(slot: string, draft?: EditorDraft) {
    const previous = this.entries.get(slot)
    if (draft) this.entries.set(slot, draft)
    else this.entries.delete(slot)
    // Tabs only render a status marker. Do not notify them on every keystroke.
    if ((slot.startsWith('memo:') || slot.startsWith('diary:')) &&
        (!!draft !== !!previous || !!draft?.submitted !== !!previous?.submitted)) this.emit()
  }

  private revisions(): Revision[] {
    const saved = this.preference<Revision[]>('history', [])
    return Array.isArray(saved) ? saved.filter(r => r && typeof r.id === 'string' && typeof r.text === 'string' && Number.isFinite(r.time)) : []
  }

  history(id: string): VersionInfo[] {
    return this.archive?.history(id) ?? this.revisions().filter(r => r.id === id)
  }

  async versionText(item: VersionInfo) {
    if (item.text !== undefined) return item.text
    if (!this.archive) throw Error('请重新打开版本历史。')
    return this.archive.versionText(item)
  }

  historyUsage() {
    return this.archive?.usage() ?? { used: this.revisions().reduce((sum, r) => sum + bytes(r.text), 0), limit: historyBudget }
  }

  /** Hold one lock across the entire read/decrypt/merge/encrypt/write cycle.
   * On browsers without Web Locks, recheck the ciphertext before committing. */
  private updateHistory(change?: (entries: Revision[]) => Revision[] | undefined) {
    const { vault, area, generation } = this
    const key = this.prefix + historySlot
    const run = async () => {
      if (!vault || !area || generation !== this.generation) return false
      for (let tries = 0; tries < 8; tries++) {
        const data = area.getItem(key)
        if (data === null) {
          this.entries.delete(historySlot)
          this.stored.delete(historySlot)
        } else if (data !== this.stored.get(historySlot)) {
          const current: EditorDraft = JSON.parse(await vault.openDraft(key, data))
          if (generation !== this.generation) return false
          if (!Array.isArray(JSON.parse(current.value))) throw Error('invalid history')
          this.entries.set(historySlot, current)
          this.stored.set(historySlot, data)
        }
        const next = change?.(this.revisions())
        if (!next) { this.emit(); return true }
        const record = { value: JSON.stringify(next), base: '' }
        const sealed = next.length ? await vault.sealDraft(key, JSON.stringify(record)) : null
        if (generation !== this.generation) return false
        if (area.getItem(key) !== data) continue
        if (sealed) area.setItem(key, sealed)
        else area.removeItem(key)
        if (area.getItem(key) !== sealed) throw Error('history write failed')
        if (sealed) {
          this.stored.set(historySlot, sealed)
          this.entries.set(historySlot, record)
        } else {
          this.stored.delete(historySlot)
          this.entries.delete(historySlot)
        }
        this.historyWarning = ''
        this.emit()
        return true
      }
      throw Error('history changed too often')
    }
    const schedule = () => typeof window !== 'undefined' && navigator.locks
      ? navigator.locks.request(key, run) : run()
    this.historyQueue = this.historyQueue.then(schedule).catch(() => {
      if (generation === this.generation) {
        this.historyWarning = '本机历史读写失败，请检查浏览器存储空间。'
        this.emit()
      }
      return false
    })
    return this.historyQueue
  }

  get historyLimit() { return this.archive ? versionLimit : 15 }

  private archiveAction(change: HistoryChange) {
    const archive = this.archive!
    const active = () => this.archive === archive
    this.historyQueue = this.historyQueue.then(async () => {
      if (!active() || !await archive.run(change, active) || !active()) return false
      if (change.kind !== 'read') {
        this.channel?.postMessage('history')
      }
      if (active()) {
        this.historyWarning = ''
        this.emit()
      }
      return true
    }).catch(() => {
      if (active()) {
        this.historyWarning = '本机历史读写失败，请检查浏览器存储空间。'
        this.emit()
      }
      return false
    })
    return this.historyQueue
  }

  refreshHistory(id = this.selectedHistory) {
    this.selectedHistory = id
    return this.archive ? this.archiveAction({ kind: 'read', id }) : this.updateHistory()
  }

  releaseHistory(id: string) {
    if (this.selectedHistory !== id) return
    this.selectedHistory = undefined
  }

  /** Only the previously saved body goes into history. Group frequent diary
   * autosaves, keeping the start of each interval. Never store in plaintext. */
  rememberVersion(id: string, text: string, automatic = false, time = Date.now()) {
    if (!text.trim()) return
    if (this.archive) {
      if (bytes(text) <= archiveBudget) return this.archiveAction({ kind: 'add', entry: { id, time, text }, automatic })
      this.historyWarning = '上一版内容超过 20 MB，未加入本机历史。'
      this.emit()
      return Promise.resolve(false)
    }
    if (!this.area || bytes(text) > historyBudget) {
      this.historyWarning = !this.area ? '浏览器存储不可用，无法保存本机历史。' : '上一版内容超过 600 KB，未加入本机历史。'
      this.emit()
      return Promise.resolve(false)
    }
    return this.updateHistory(entries => {
      const last = entries.find(r => r.id === id)
      if (last?.text === text || (automatic && last && time - last.time < 60000)) return
      const current = { id, time, text }
      let used = 0
      let count = 0
      return [current, ...entries].filter(r => {
        if (r.id === id && (r.text === text && r !== current || ++count > 15)) return false
        const size = bytes(r.text)
        if (used + size > historyBudget) return false
        used += size
        return true
      })
    })
  }

  forgetHistory(id: string) {
    if (this.archive) return this.archiveAction({ kind: 'clear', id })
    return this.updateHistory(entries => entries.some(r => r.id === id) ? entries.filter(r => r.id !== id) : undefined)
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

  /** Make a sensitive preference visible only after its encrypted copy
   * actually reached local storage. A lock cancels an outstanding write. */
  async savePrivatePreference(name: string, value: unknown): Promise<boolean> {
    const slot = 'pref:' + name
    const area = this.area
    if (!area || !this.vault) return false
    const key = this.prefix + slot
    const previous = this.stored.get(slot) ?? null
    if (value === null) {
      if (area.getItem(key) !== previous) return false
      area.removeItem(key)
      if (area.getItem(key) !== null) return false
      this.writes.delete(slot)
      this.stored.delete(slot)
      this.setEntry(slot)
      return true
    }
    const draft = { value: JSON.stringify(value), base: '' }
    const revision = this.nextWrite(slot)
    const generation = this.generation
    const current = () => generation === this.generation && this.writes.get(slot) === revision
    if (!await this.write(slot, draft, revision, () => current() && area.getItem(key) === previous) || !current()) return false
    this.setEntry(slot, draft)
    return true
  }

  /** Write a draft to storage now. Supersedes any paused backup of the slot. */
  async put(slot: string, draft: EditorDraft, canWrite?: () => boolean): Promise<boolean> {
    this.cancel(slot)
    this.cancelBackup(slot)
    if (draft.submitted && (slot.startsWith('memo:') || slot.startsWith('diary:'))) this.pending.set(slot, draft)
    this.setEntry(slot, draft)
    return this.write(slot, draft, this.nextWrite(slot), canWrite)
  }

  /**
   * Remember a draft now and back it up once typing pauses.
   *
   * `put` seals and writes on every call. Called for every keystroke — which is
   * what the editors do — that was an AES-GCM seal of the whole text plus a
   * synchronous localStorage write and read-back per character, and a long
   * diary can feel that on a slow phone. The in-memory entry is set at once,
   * exactly as `put` sets it; only the encrypted copy waits, until
   * {@link BACKUP_PAUSE_MS} after the last keystroke. Whatever needs the copy
   * on disk sooner — a submit, the page going away, the session closing —
   * calls {@link EditorDrafts.flushBackups}, and any `put` of the slot
   * supersedes the paused write outright.
   * @param slot - the editor slot.
   * @param draft - the draft.
   * @param done - told whether this revision reached storage, when it was still the newest.
   */
  backup(slot: string, draft: EditorDraft, done?: (ok: boolean) => void): void {
    if (slot.startsWith('memo:') || slot.startsWith('diary:')) {
      this.lastEditAt = Date.now()
      if (!this.editStarts.has(slot)) this.editStarts.set(slot, this.lastEditAt)
      this.onEditorInput?.()
    }
    this.cancel(slot)
    this.cancelBackup(slot)
    this.setEntry(slot, draft)
    const timer = setTimeout(() => {
      this.backups.delete(slot)
      void this.write(slot, draft, this.nextWrite(slot), undefined, done)
    }, BACKUP_PAUSE_MS)
    this.backups.set(slot, { timer, done })
  }

  /** Write every paused backup now. */
  flushBackups(): void {
    for (const [slot, paused] of this.backups) {
      clearTimeout(paused.timer)
      this.backups.delete(slot)
      const draft = this.get(slot)
      if (draft) void this.write(slot, draft, this.nextWrite(slot), undefined, paused.done)
    }
  }

  private cancelBackup(slot: string): void {
    clearTimeout(this.backups.get(slot)?.timer)
    this.backups.delete(slot)
  }

  private revision = 0

  private nextWrite(slot: string): number {
    const revision = ++this.revision
    this.writes.set(slot, revision)
    return revision
  }

  private readonly inFlight = new Set<Promise<boolean>>()

  private readonly unbacked = new Set<string>()

  /** Wait for the latest editor revisions before dropping the unlocked key. */
  async drain(): Promise<boolean> {
    do {
      this.flushBackups()
      await Promise.all([...this.inFlight, this.historyQueue])
    } while (this.inFlight.size || this.backups.size)
    return this.unbacked.size === 0
  }

  private write(...args: Parameters<EditorDrafts['sealAndStore']>): Promise<boolean> {
    const task = this.sealAndStore(...args)
    this.inFlight.add(task)
    void task.finally(() => this.inFlight.delete(task))
    return task
  }

  /**
   * Seal and store one revision.
   *
   * Encryption finishes out of order, so a write checks afterwards that it is
   * still the newest asked for; a discarded slot has no number left to match.
   * The session's generation is captured too: a write flushed out by
   * {@link EditorDrafts.close} has no session left to protect or to notify,
   * and must not read the cleared state as "another tab wrote here".
   */
  private async sealAndStore(
    slot: string, draft: EditorDraft, revision: number, canWrite?: () => boolean, done?: (ok: boolean) => void,
  ): Promise<boolean> {
    const { area, vault, generation } = this
    const key = this.prefix + slot
    const finish = (ok: boolean): boolean => {
      if (generation === this.generation && this.entries.get(slot) === draft &&
          this.writes.get(slot) === revision && !slot.startsWith('pref:')) {
        if (ok || draft.submitted) this.unbacked.delete(slot)
        else this.unbacked.add(slot)
      }
      done?.(ok)
      return ok
    }
    if (!area || !vault) return finish(false)
    try {
      const data = await vault.sealDraft(key, JSON.stringify(draft))
      if (this.writes.get(slot) !== revision || (canWrite && !canWrite())) return finish(false)
      if (generation === this.generation && this.changedElsewhere(slot)) return finish(false)
      area.setItem(key, data)
      if (area.getItem(key) !== data) return finish(false)
      if (generation === this.generation) this.stored.set(slot, data)
      return finish(true)
    } catch {
      return finish(false)
    }
  }

  schedule(slot: string, save: () => void): void {
    this.cancel(slot)
    const remaining = (this.editStarts.get(slot) ?? Date.now()) + 60_000 - Date.now()
    const timer = setTimeout(() => this.commit(slot), Math.max(0, Math.min(DIARY_SAVE_MS, remaining)))
    this.timers.set(slot, { timer, save })
  }

  private commit(slot: string) {
    const scheduled = this.timers.get(slot)
    if (!scheduled) return
    this.cancel(slot)
    this.firstEditAt = this.editStarts.get(slot) ?? 0
    try {
      if (!this.changedElsewhere(slot)) scheduled.save()
    } finally {
      this.firstEditAt = 0
      this.editStarts.delete(slot)
    }
  }

  /** Only valid, scheduled edits are submitted. Quick capture stays a draft. */
  flushEditors(): void {
    for (const slot of [...this.timers.keys()]) this.commit(slot)
    this.flushBackups()
  }

  cancel(slot: string): void {
    clearTimeout(this.timers.get(slot)?.timer)
    this.timers.delete(slot)
  }

  /** Keep the encrypted backup until the server has acknowledged this revision. */
  submitted(slot: string, id: string, content: string): void {
    this.editStarts.delete(slot)
    const draft = this.get(slot)
    if (!draft) return
    const revision = { ...draft, submitted: { id, content } }
    void this.put(slot, revision)
    // Typing the next note must not overwrite a note still awaiting its first PUT.
    if (slot === this.capture) this.capture = this.nextCapture() ?? `capture:${id}`
  }

  abandon(slot: string): void {
    const pending = this.pending.get(slot)
    if (pending) void this.put(slot, pending)
    else this.discard(slot)
  }

  /** The queue now owns these submitted versions. Keep the UI receipt until
   * cloud acknowledgement, but free the larger, duplicate localStorage body.
   * An edit that began meanwhile must keep its own independently sealed draft. */
  queued(): void {
    if (!this.area) return
    for (const [slot, draft] of this.pending) {
      if (draft !== this.entries.get(slot)) continue
      const key = this.prefix + slot
      this.writes.delete(slot)
      this.unbacked.delete(slot)
      if (this.area.getItem(key) === this.stored.get(slot)) this.area.removeItem(key)
      this.stored.delete(slot)
    }
  }

  saved(): void {
    this.pending.clear()
    const pending = this.savedList.some(item => item.submitted)
    for (const [slot, draft] of this.entries) {
      if (draft.submitted) this.discard(slot)
    }
    if (pending) this.updateSavedList()
  }

  discard(slot: string): void {
    this.editStarts.delete(slot)
    this.unbacked.delete(slot)
    this.pending.delete(slot)
    this.cancel(slot)
    this.cancelBackup(slot)
    this.staleSlots.delete(slot)
    this.setEntry(slot)
    this.writes.delete(slot)
    const key = this.prefix + slot
    // Don't remove a newer draft written by a second tab.
    if (this.area && this.area.getItem(key) === this.stored.get(slot)) this.area.removeItem(key)
    this.stored.delete(slot)
  }

  close(): void {
    this.undo.clear()
    // A backup paused mid-keystroke is written out before the session goes;
    // the writes are keyed to the old generation so they still land afterwards.
    this.flushBackups()
    this.generation++
    if (typeof window !== 'undefined') {
      window.removeEventListener('storage', this.onStorage)
      window.removeEventListener('pagehide', this.onLeaving)
      document.removeEventListener('visibilitychange', this.onLeaving)
    }
    this.channel?.close()
    this.channel = undefined
    this.archive = undefined
    this.selectedHistory = undefined
    this.tabNotice = this.historyWarning = ''
    for (const slot of this.timers.keys()) this.cancel(slot)
    this.entries.clear()
    this.pending.clear()
    this.savedList = []
    this.staleSlots.clear()
    this.editStarts.clear()
    this.lastEditAt = 0
    this.unbacked.clear()
    this.stored.clear()
    this.capture = 'capture'
    this.vault = undefined
  }

  clear(): void {
    this.close()
    this.writes.clear()
    void clearLocal('history', this.prefix).catch(() => {})
    if (!this.area) return
    for (const key of this.area.keys()) if (key.startsWith(this.prefix)) this.area.removeItem(key)
  }
}
