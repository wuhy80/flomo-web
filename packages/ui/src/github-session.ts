/**
 * The browser-side session: it owns a {@link FlomoVault} and talks to GitHub
 * directly with a fine-grained PAT held in local storage.
 *
 * Two secrets live in the browser, at two different strengths. The PAT is the
 * weaker one: a stolen token yields *ciphertext only*, because the vault key is
 * derived from the password on demand. The stronger one is the derived key
 * itself, which the device-trust store may hold for three days after a password
 * entry the user asked to remember — whoever can read the browser's storage can
 * then read the notes too. That is opt-in per unlock, which is what makes the
 * PAT-in-localStorage default acceptable.
 *
 * @module @flomo/ui/github-session
 */

import {
  CachingTextStore,
  FlomoVault,
  GitHubContentsStore,
  GitHubError,
  describeImportResult,
  isExternalMediaRef,
  nodeRef,
  parseMemosJson,
  readNodeRef,
  tagKey,
  tagStats,
  WrongPasswordError,
} from '@flomo/core'
import type { ArchiveWriter, CacheArea, ExternalMediaStore, Memo, TagStat, TextStore, Todo, TodoPatch } from '@flomo/core'

import { clearTrust, loadTrust, saveTrust } from './device-trust.ts'
import { EditorDrafts } from './editor-drafts.ts'
import type { Bookmark } from './diary-review.ts'
import { MAX_EDGE, prepareImage, trialEncode } from './image-attach.ts'
import { describeError } from './session.ts'
import type {
  FlomoSession,
  ImageStats,
  SessionSnapshot,
  TodoQuickFields,
  TodoBatch,
  UnlockOptions,
} from './session.ts'

/** How to reach the data repository. */
export interface GitHubSessionOptions {
  owner: string
  repo: string
  token: string
  branch?: string
  /** Debounce window for auto-save, in milliseconds. */
  autoSaveMs?: number
  /**
   * Where to keep a copy of the ciphertext for offline reading.
   *
   * Omit to run online-only. What gets cached is never plaintext, so supplying
   * this costs nothing in secrecy.
   */
  cache?: CacheArea
  /**
   * Where to put newly attached images.
   *
   * Omit to keep them in the repository, which is the original behaviour and
   * still the right one for a notebook with a handful of pictures. Supplying a
   * bucket moves the ciphertext out of Git history, where it would otherwise
   * stay forever.
   */
  media?: ExternalMediaStore
}

/** Default debounce: long enough to batch a burst of typing, short enough to feel safe. */
export const DEFAULT_AUTOSAVE_MS = 1500

/**
 * Whether an error means GitHub rejected the token itself — expired, revoked or
 * mistyped. Only a 401 names the credentials; a 404 on a vault path would be an
 * absent file, and everything else is network or server trouble.
 * @param error - whatever was thrown.
 * @returns true when the token is the culprit.
 */
function isAuthFailure(error: unknown): boolean {
  return error instanceof GitHubError && error.status === 401
}

/**
 * A {@link FlomoSession} backed by a git repository.
 */
export class GitHubVaultSession implements FlomoSession {
  readonly drafts: EditorDrafts
  private pendingSaves = 0
  private readonly store: TextStore
  private readonly caching: CachingTextStore | null
  private readonly autoSaveMs: number
  private readonly listeners = new Set<() => void>()
  private readonly repository: string
  private readonly media: ExternalMediaStore | null

  private vault: FlomoVault | null = null
  private snapshot: SessionSnapshot = {
    status: 'probing',
    memos: [],
    tags: [],
    todos: [],
    error: null,
    saving: false,
    offline: false,
    authFailed: false,
    lastSavedAt: null,
    recoveryCode: null,
  }

  private autoSaveTimer: ReturnType<typeof setTimeout> | null = null

  /**
   * @param options - repository coordinates, token, debounce window and cache.
   */
  constructor(options: GitHubSessionOptions) {
    this.repository = `${options.owner}/${options.repo}`
    this.drafts = new EditorDrafts(options.cache, `${this.repository}@${options.branch ?? ''}`)

    const inner = new GitHubContentsStore({
      token: options.token,
      owner: options.owner,
      repo: options.repo,
      ...(options.branch ? { branch: options.branch } : {}),
    })

    this.caching = options.cache
      ? new CachingTextStore({
          inner,
          area: options.cache,
          // Per repository and branch, so switching vaults never surfaces the
          // previous one's blobs.
          prefix: `flomo-sim:cache:v1:${options.owner}/${options.repo}@${options.branch ?? 'default'}`,
          onMode: (offline) => this.update({ offline }),
        })
      : null

    this.store = this.caching ?? inner
    this.media = options.media ?? null
    this.autoSaveMs = options.autoSaveMs ?? DEFAULT_AUTOSAVE_MS
  }

  /** @returns the repository slug, for display in the UI. */
  get slug(): string {
    return this.repository
  }

  /**
   * Take ownership of an opened vault, wiring the media sink it should use.
   *
   * One place rather than five: every path that unlocks (password, recovery,
   * remembered key, re-initialization) must end up with the same media routing,
   * and missing one would silently keep putting new images in the repository.
   * @param vault - the vault that just opened.
   */
  private async adopt(vault: FlomoVault): Promise<void> {
    vault.attachMediaStore(this.media)
    await this.drafts.load(vault, vault.all())
    vault.canWriteTodoSource = (day, memo) => {
      for (const slot of ['diary:' + day, 'memo:' + memo.id]) {
        const draft = this.drafts.get(slot)
        if (draft && !draft.submitted && draft.value !== memo.content) return false
      }
      void this.drafts.rememberVersion(memo.id, memo.content, false)
      return true
    }
    this.vault = vault
  }

  /**
   * Drop the cached ciphertext for this repository.
   *
   * Used when the user disconnects a device: the cache is harmless, but leaving
   * it behind would be surprising for an action described as clearing local
   * credentials.
   */
  clearCache(): void {
    this.drafts.clear()
    this.caching?.clear()
  }

  /**
   * Subscribe to snapshot changes.
   * @param listener - called after every state transition.
   * @returns an unsubscribe function.
   */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /** @returns the current snapshot; stable between changes. */
  getSnapshot(): SessionSnapshot {
    return this.snapshot
  }

  /**
   * Replace part of the snapshot and notify subscribers.
   * @param patch - fields to merge in.
   */
  private update(patch: Partial<SessionSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch }
    for (const listener of this.listeners) listener()
  }

  /**
   * Rebuild the memo and tag views from the vault.
   * @param patch - additional snapshot fields to set alongside.
   */
  private syncFromVault(patch: Partial<SessionSnapshot> = {}): void {
    const memos: Memo[] = this.vault ? this.vault.all() : []
    const tags: TagStat[] = tagStats(memos)
    if (this.vault) {
      // Tags minted from the manager that no memo carries yet: appended with a
      // zero count so the sidebar, completion and the manager all agree on the
      // vocabulary. The loop also skips one that a memo started using since.
      const known = new Set(tags.map((stat) => tagKey(stat.tag)))
      for (const tag of this.vault.addedTags()) {
        const key = tagKey(tag)
        if (known.has(key)) continue
        known.add(key)
        tags.push({ tag, count: 0 })
      }
    }
    const todos: Todo[] = this.vault ? this.vault.todos() : []
    this.update({ memos, tags, todos, todoTrash: this.vault?.todoTrash() ?? [],
      canUndoTodos: this.vault?.canUndoTodos ?? false, trashed: this.vault?.trashed() ?? [], ...patch })
  }

  /** {@inheritDoc FlomoSession.refresh} */
  async refresh(): Promise<void> {
    this.drafts.close()
    this.update({ status: 'probing', error: null, authFailed: false, memos: [], trashed: [], tags: [], todos: [], todoTrash: [], canUndoTodos: false })
    try {
      const exists = await FlomoVault.exists(this.store)
      this.vault = null

      // Device trust: a remembered key younger than three days reopens the vault
      // without the gate. A key that no longer matches — the password changed on
      // another device, the repository was switched — is discarded, and the user
      // simply sees the password form as before.
      if (exists) {
        const trust = loadTrust()
        if (trust !== null) {
          try {
            const vault = await FlomoVault.openWithRecovery(this.store, trust.key)
            await vault.loadAll()
            await this.adopt(vault)
            this.syncFromVault({
              status: 'unlocked',
              error: null,
              authFailed: false,
              lastSavedAt: null,
            })
            return
          } catch {
            clearTrust()
          }
        }
      }

      this.syncFromVault({
        status: exists ? 'locked' : 'empty',
        error: null,
        lastSavedAt: null,
      })
    } catch (error) {
      this.update({ status: 'error', error: describeError(error), authFailed: isAuthFailure(error) })
    }
  }

  /** {@inheritDoc FlomoSession.create} */
  async create(password: string, options?: UnlockOptions): Promise<void> {
    this.update({ status: 'unlocking', error: null })
    try {
      const { vault, recoveryCode } = await FlomoVault.create(this.store, password)
      if (options?.remember) saveTrust(vault.rawKeyBase64)
      await this.adopt(vault)
      this.syncFromVault({ status: 'unlocked', error: null, authFailed: false, recoveryCode })
    } catch (error) {
      this.vault = null
      // Re-probe rather than assuming `empty`. The likeliest failure is that a vault
      // already exists — another device created it between the probe and the click —
      // and the create form is chosen from `status === 'empty'` while the gate only
      // offers a way through to the unlock form when it believes a vault exists.
      // Assuming `empty` therefore strands the user on a form whose own error
      // message tells them to use the other one.
      await this.refresh()
      this.update({ error: describeError(error) })
    }
  }

  /** {@inheritDoc FlomoSession.unlock} */
  async unlock(password: string, options?: UnlockOptions): Promise<void> {
    this.update({ status: 'unlocking', error: null })
    try {
      const vault = await FlomoVault.open(this.store, password)
      await vault.loadAll()
      if (options?.remember) saveTrust(vault.rawKeyBase64)
      await this.adopt(vault)
      this.syncFromVault({ status: 'unlocked', error: null, authFailed: false })
    } catch (error) {
      const message =
        error instanceof WrongPasswordError ? error.message : describeError(error)
      this.update({ status: 'locked', error: message, authFailed: isAuthFailure(error) })
    }
  }

  /** {@inheritDoc FlomoSession.unlockWithRecovery} */
  async unlockWithRecovery(code: string, options?: UnlockOptions): Promise<void> {
    this.update({ status: 'unlocking', error: null })
    try {
      const vault = await FlomoVault.openWithRecovery(this.store, code)
      await vault.loadAll()
      if (options?.remember) saveTrust(vault.rawKeyBase64)
      await this.adopt(vault)
      this.syncFromVault({ status: 'unlocked', error: null, authFailed: false })
    } catch (error) {
      const message =
        error instanceof WrongPasswordError ? '恢复码与该保险库不匹配。' : describeError(error)
      this.update({ status: 'locked', error: message, authFailed: isAuthFailure(error) })
    }
  }

  /** {@inheritDoc FlomoSession.resetLocal} */
  resetLocal(): void {
    clearTrust()
    this.clearCache()
  }

  /** {@inheritDoc FlomoSession.reinitialize} */
  async reinitialize(password: string, options?: UnlockOptions): Promise<void> {
    this.update({ status: 'unlocking', error: null })
    try {
      // Local state first: a trusted key from the previous vault must not
      // outlive it, or the next refresh would try to open the new vault with
      // the old key and quietly fall back to the password form anyway.
      this.resetLocal()
      const { vault, recoveryCode } = await FlomoVault.reinitialize(this.store, password)
      // A brand-new vault, so nothing is expected to load; the previous shards
      // have been moved into the backup directory, which is why this does not
      // throw on ciphertext it cannot decrypt.
      await vault.loadAll()
      if (options?.remember) saveTrust(vault.rawKeyBase64)
      await this.adopt(vault)
      this.syncFromVault({ status: 'unlocked', error: null, recoveryCode })
    } catch (error) {
      this.vault = null
      this.update({ status: 'locked', error: `重新初始化失败：${describeError(error)}` })
    }
  }

  /** {@inheritDoc FlomoSession.migrateMedia} */
  async migrateMedia(
    onProgress?: (done: number, total: number) => void,
  ): Promise<{ migrated: number; failed: number }> {
    const vault = this.vault
    if (vault === null) throw new Error('请先解锁保险库。')
    if (this.media === null) throw new Error('还没有配置对象存储。')

    const refs = vault.imageRefs().filter((ref) => !isExternalMediaRef(ref))
    const replacements = new Map<string, string>()
    const moved: Array<{ ref: string; sha: string }> = []
    let failed = 0

    for (const ref of refs) {
      try {
        const { bytes, sha } = await vault.readSealedMedia(ref)
        const slash = ref.lastIndexOf('/')
        const day = ref.slice(0, slash)
        const name = ref.slice(slash + 1)
        replacements.set(ref, await this.media.put(day, name, bytes))
        moved.push({ ref, sha })
      } catch {
        // One unreadable picture must not abort the other three hundred.
        failed += 1
      }
      onProgress?.(replacements.size + failed, refs.length)
    }

    if (replacements.size > 0) {
      vault.rewriteMediaRefs(replacements)
      await vault.flush()
      // Only after the refs are persisted: deleting first would leave the body
      // pointing at a file that no longer exists if the flush failed.
      for (const item of moved) await vault.dropRepositoryMedia(item.ref, item.sha)
    }

    return { migrated: replacements.size, failed }
  }

  /** {@inheritDoc FlomoSession.recompressMedia} */
  async recompressMedia(
    onProgress?: (done: number, total: number) => void,
  ): Promise<{ compressed: number; skipped: number; failed: number; savedBytes: number }> {
    const vault = this.vault
    if (vault === null) throw new Error('请先解锁保险库。')

    const refs = vault.imageRefs()
    let compressed = 0
    let skipped = 0
    let failed = 0
    let savedBytes = 0

    for (const ref of refs) {
      try {
        const { bytes, mime } = await vault.readImage(ref)
        const name = ref.slice(ref.lastIndexOf('/') + 1)
        const prepared = await prepareImage(
          new File([bytes as unknown as BlobPart], name, { type: mime }),
        )
        if (typeof prepared === 'string') {
          skipped += 1
        } else {
          const saved = bytes.length - prepared.bytes.length
          // Rewriting costs a new commit (and leaves the old blob in history for
          // repository files), so a rounding-error saving is not worth it.
          if (saved >= 16 * 1024 && saved >= bytes.length * 0.15) {
            await vault.replaceImage(ref, prepared.bytes, prepared.mime)
            compressed += 1
            savedBytes += saved
          } else {
            skipped += 1
          }
        }
      } catch {
        failed += 1
      }
      onProgress?.(compressed + skipped + failed, refs.length)
    }

    return { compressed, skipped, failed, savedBytes }
  }

  /** {@inheritDoc FlomoSession.mediaStats} */
  async mediaStats(onProgress?: (done: number, total: number) => void): Promise<ImageStats> {
    const vault = this.vault
    if (vault === null) throw new Error('请先解锁保险库。')

    const refs = vault.imageRefs()
    let failed = 0
    let originalBytes = 0
    let storedBytes = 0
    const byMime = new Map<string, { count: number; bytes: number }>()
    // Two alternatives worth quoting; the second keeps today's quality and only
    // shrinks the pixels, so text-heavy screenshots lose the least detail.
    const trials = [
      { label: '质量 0.70、最长边 2048', edge: MAX_EDGE, quality: 0.7, total: 0 },
      { label: '质量 0.82、最长边 1600', edge: 1600, quality: 0.82, total: 0 },
    ]

    let done = 0
    for (const ref of refs) {
      try {
        const stored = await vault.readStoredPayload(ref)
        storedBytes += stored.bytes.length
        const { bytes, mime } = await vault.readImage(ref)
        originalBytes += bytes.length
        const bucket = byMime.get(mime) ?? { count: 0, bytes: 0 }
        bucket.count += 1
        bucket.bytes += bytes.length
        byMime.set(mime, bucket)
        for (const trial of trials) {
          const encoded = await trialEncode(bytes, mime, trial.edge, trial.quality)
          // Same rule as the rewrite pass: an image only counts as smaller if
          // the trial really is smaller; otherwise keep its current size.
          trial.total +=
            encoded !== null && encoded.length < bytes.length ? encoded.length : bytes.length
        }
      } catch {
        failed += 1
      }
      done += 1
      onProgress?.(done, refs.length)
    }

    return {
      images: refs.length,
      failed,
      originalBytes,
      storedBytes,
      byMime: [...byMime.entries()]
        .map(([mime, value]) => ({ mime, ...value }))
        .sort((a, b) => b.bytes - a.bytes),
      estimates: trials.map((trial) => ({
        label: trial.label,
        bytes: trial.total,
        savedBytes: Math.max(0, originalBytes - trial.total),
      })),
    }
  }

  /** {@inheritDoc FlomoSession.dismissRecovery} */
  dismissRecovery(): void {
    this.update({ recoveryCode: null })
  }

  /**
   * Run a mutation against the vault and re-render.
   * @param mutate - the change to apply.
   * @returns whatever the mutation produced.
   */
  private mutate<T>(mutate: (vault: FlomoVault) => T): T {
    if (!this.vault) throw new Error('保险库尚未解锁。')
    const result = mutate(this.vault)
    this.syncFromVault()
    this.scheduleAutoSave()
    return result
  }

  /** {@inheritDoc FlomoSession.add} */
  add(content: string, images?: string[], editorMode?: Memo['editorMode']): Memo {
    return this.mutate((vault) => vault.add(content, images, editorMode))
  }

  /** {@inheritDoc FlomoSession.addTag} */
  addTag(tag: string): { tag: string; added: boolean } {
    return this.mutate((vault) => vault.addTag(tag))
  }

  /** {@inheritDoc FlomoSession.removeTag} */
  removeTag(tag: string): { tag: string; memos: number; listed: boolean } {
    return this.mutate((vault) => vault.removeTag(tag))
  }

  /** {@inheritDoc FlomoSession.addImage} */
  async addImage(bytes: Uint8Array, mime: string): Promise<string> {
    if (!this.vault) throw new Error('保险库尚未解锁。')
    // Uploaded eagerly rather than through the dirty-shard path: media lives in
    // its own day directory, and a paste should be in the repository before the
    // memo that references it can be saved.
    return this.vault.addImage(bytes, mime)
  }

  async backup(writer: ArchiveWriter) {
    const vault = this.vault
    if (!vault) throw new Error('保险库尚未解锁。')
    const stars = this.drafts.preference<Bookmark[]>('node-stars', [])
    await vault.backup(writer)
    if (stars.length) {
      const data = await vault.sealDraft('diary-bookmarks/v1', JSON.stringify(stars))
      writer.write('diary-bookmarks.json', new TextEncoder().encode(data))
    }
  }

  async importBookmarks(data: string) {
    const vault = this.vault
    if (!vault) throw new Error('保险库尚未解锁。')
    const entries = JSON.parse(await vault.openDraft('diary-bookmarks/v1', data))
    if (!Array.isArray(entries) || vault !== this.vault) throw new Error('书签文件无效。')
    const stars = this.drafts.preference<Bookmark[]>('node-stars', [])
    const known = new Set(stars.map(nodeRef))
    const before = stars.length
    for (const entry of entries) {
      if (!entry || typeof entry.title !== 'string' || typeof entry.day !== 'string' ||
          !Number.isSafeInteger(entry.at) || typeof entry.token !== 'string' ||
          !readNodeRef(nodeRef(entry).slice(2, -1))) throw new Error('书签文件无效。')
      const key = nodeRef(entry)
      if (known.has(key)) continue
      known.add(key)
      stars.push(entry)
    }
    if (stars.length > before && !await this.drafts.savePreference('node-stars', stars)) throw new Error('书签未能写入本机。')
    return stars.length - before
  }

  /** {@inheritDoc FlomoSession.readImage} */
  async readImage(ref: string): Promise<{ bytes: Uint8Array; mime: string }> {
    if (!this.vault) throw new Error('保险库尚未解锁。')
    return this.vault.readImage(ref)
  }

  /** {@inheritDoc FlomoSession.edit} */
  edit(id: string, content: string, legacyMode?: Memo['editorMode']): void {
    this.mutate((vault) => vault.edit(id, content, legacyMode))
  }

  /** {@inheritDoc FlomoSession.remove} */
  remove(id: string): void {
    this.mutate((vault) => vault.trash(id))
  }

  restoreMemo(id: string): boolean {
    return this.mutate(vault => vault.restore(id))
  }

  purgeMemo(id: string): boolean {
    const purged = this.mutate(vault => vault.purge(id))
    if (purged) void this.drafts.forgetHistory(id)
    return purged
  }

  /** {@inheritDoc FlomoSession.pin} */
  pin(id: string, pinned?: boolean): void {
    this.mutate((vault) => vault.pin(id, pinned))
  }

  private changeTodos<T>(change: (vault: FlomoVault) => T): T {
    return this.mutate((vault) => vault.changeTodos(() => change(vault)))
  }

  private createTask(vault: FlomoVault, fields: TodoQuickFields, parentId?: string | null): Todo {
    const item = vault.addTodo(fields.content, parentId ?? null)
    return vault.updateTodo(item.id, fields)
  }

  linkTodos(memoId: string, day: string, selected: number[]): number {
    return this.changeTodos(vault => vault.linkTodos(memoId, day, selected))
  }

  batchTodos(action: TodoBatch): void {
    if (action.type === 'undo') return this.mutate(vault => vault.undoTodos())
    if (action.type === 'purge') return this.mutate(vault => vault.purgeTodo(action.id))
    this.changeTodos(vault => {
      switch (action.type) {
        case 'add':
          for (const { subtasks, ...fields } of action.rows.slice().reverse()) {
            const item = this.createTask(vault, fields)
            for (const title of subtasks?.slice().reverse() ?? []) vault.addTodo(title, item.id)
          }
          break
        case 'edit': for (const id of action.ids) vault.updateTodo(id, action.patch); break
        case 'complete': for (const id of action.ids) vault.toggleTodo(id, true); break
        case 'restore': vault.restoreTodo(action.id); break
        case 'duplicate': vault.duplicateTodo(action.id); break
      }
    })
  }

  /** {@inheritDoc FlomoSession.addTodo} */
  addTodo(content: string, parentId?: string | null): void {
    this.changeTodos((vault) => vault.addTodo(content, parentId ?? null))
  }

  /** {@inheritDoc FlomoSession.addTodoFields} */
  addTodoFields(fields: TodoQuickFields, parentId?: string | null): Todo {
    return this.changeTodos(vault => this.createTask(vault, fields, parentId))
  }

  /** {@inheritDoc FlomoSession.updateTodo} */
  updateTodo(id: string, patch: TodoPatch): void {
    this.changeTodos((vault) => vault.updateTodo(id, patch))
  }

  /** {@inheritDoc FlomoSession.editTodo} */
  editTodo(id: string, content: string): void {
    this.changeTodos((vault) => vault.editTodo(id, content))
  }

  /** {@inheritDoc FlomoSession.toggleTodo} */
  toggleTodo(id: string, done?: boolean): void {
    this.changeTodos((vault) => vault.toggleTodo(id, done))
  }

  /** {@inheritDoc FlomoSession.removeTodo} */
  removeTodo(id: string): void {
    this.changeTodos((vault) => vault.removeTodo(id))
  }

  /** {@inheritDoc FlomoSession.indentTodo} */
  indentTodo(id: string): void {
    this.changeTodos((vault) => vault.indentTodo(id))
  }

  /** {@inheritDoc FlomoSession.outdentTodo} */
  outdentTodo(id: string): void {
    this.changeTodos((vault) => vault.outdentTodo(id))
  }

  /** {@inheritDoc FlomoSession.moveTodo} */
  moveTodo(id: string, dir: -1 | 1): void {
    this.changeTodos((vault) => vault.moveTodo(id, dir))
  }

  /** {@inheritDoc FlomoSession.moveTodoUnder} */
  moveTodoUnder(id: string, parentId: string): void {
    this.changeTodos((vault) => vault.moveTodoUnder(id, parentId))
  }

  /** {@inheritDoc FlomoSession.moveTodoBeside} */
  moveTodoBeside(id: string, targetId: string, side: 'before' | 'after'): void {
    this.changeTodos((vault) => vault.moveTodoBeside(id, targetId, side))
  }

  /** {@inheritDoc FlomoSession.clearCompletedTodos} */
  clearCompletedTodos(): void {
    this.changeTodos((vault) => vault.clearCompletedTodos())
  }

  /** {@inheritDoc FlomoSession.importJson} */
  async importJson(text: string): Promise<string> {
    if (!this.vault) throw new Error('保险库尚未解锁。')
    const result = parseMemosJson(text)
    const { added, duplicates } = this.vault.merge(result.memos)
    this.syncFromVault()
    this.scheduleAutoSave()
    // Import is the one edit worth persisting eagerly: the user just handed us
    // a file and will expect it to be safe without waiting out the debounce.
    await this.save()
    return describeImportResult(added, duplicates, result)
  }

  /**
   * Arm the debounced auto-save, replacing any pending timer.
   *
   * The write is optimistic: the UI already shows the edit, and a failure
   * surfaces as the error banner while the dirty shard stays pending.
   */
  private scheduleAutoSave(): void {
    if (this.autoSaveTimer !== null) clearTimeout(this.autoSaveTimer)
    this.autoSaveTimer = setTimeout(() => {
      this.autoSaveTimer = null
      void this.save()
    }, this.autoSaveMs)
  }

  /** {@inheritDoc FlomoSession.save} */
  async save(): Promise<void> {
    const vault = this.vault
    if (!vault) return
    if (!vault.hasPendingWrites) {
      // e.g. the author only changed trailing whitespace. There's no PUT to await.
      this.drafts.saved()
      this.update({})
      return
    }
    if (this.autoSaveTimer !== null) clearTimeout(this.autoSaveTimer)
    this.autoSaveTimer = null
    this.pendingSaves++
    this.update({ saving: true })
    try {
      await vault.flush()
      if (vault !== this.vault) return
      this.drafts.notifySaved()
      if (!vault.hasPendingWrites) this.drafts.saved()
      this.update({
        error: null,
        authFailed: false,
        lastSavedAt: new Date().toISOString(),
      })
    } catch (error) {
      this.update({ authFailed: isAuthFailure(error), error: `保存失败：${describeError(error)}` })
    } finally {
      this.pendingSaves--
      this.update({ saving: this.pendingSaves > 0 })
    }
  }

  /** Stop the auto-save timer; call on unmount. */
  dispose(): void {
    this.drafts.close()
    if (this.autoSaveTimer !== null) clearTimeout(this.autoSaveTimer)
    this.autoSaveTimer = null
    this.listeners.clear()
  }
}
