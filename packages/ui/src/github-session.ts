/**
 * The browser-side session: it owns a {@link FlomoVault} and talks to GitHub
 * directly with a fine-grained PAT held in local storage.
 *
 * Optional COS credentials are encrypted locally under the vault key.
 * The GitHub token and derived vault key have different roles. The PAT is the
 * weaker one: a stolen token yields *ciphertext only*, because the vault key is
 * derived from the password on demand. The stronger one is the derived key
 * itself, which the device-trust store may hold for a chosen period after a password
 * entry the user asked to remember — whoever can read the browser's storage can
 * then read the notes too. That is opt-in per unlock, which is what makes the
 * PAT-in-localStorage default acceptable.
 *
 * @module @flomo/ui/github-session
 */

import {
  HEADER_FILE,
  cosConfig,
  createCosMediaStore,
  type CosConfig,
  readVaultFiles,
  readVaultListing,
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
import type { ArchiveWriter, CacheArea, ExternalMediaStore, GitHubFile, Memo, TextStore, Todo, TodoPatch, VaultFiles } from '@flomo/core'

import { PendingImages } from './pending-images.ts'
import { PendingEdits } from './pending-edits.ts'
import { clearTrust, loadTrust, rememberUnlock } from './device-trust.ts'
import { VaultCache, type CachedVault } from './vault-cache.ts'
import { DIARY_SAVE_MS, EditorDrafts } from './editor-drafts.ts'
import { diaryDayOf } from './views.ts'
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
  /** Refresh an expiring login before the cloud probe, independently of local decryption. */
  renew?: () => Promise<string | null>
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

function isOffline(error: unknown): boolean {
  return (error instanceof TypeError && /fetch|network|load failed|COS 网络请求失败/i.test(error.message)) ||
    (error instanceof GitHubError && error.status === 0)
}

// Vault records are immutable, including the ancestors of changed subtasks.
// Compare order as well as identity so a pin or drag still updates the view.
function sameList<T>(previous: readonly T[], current: readonly T[]): boolean {
  return previous.length === current.length && current.every((item, i) => item === previous[i])
}

function stableList<T>(previous: readonly T[] | undefined, current: readonly T[]): readonly T[] {
  return previous && sameList(previous, current) ? previous : current
}

/**
 * A {@link FlomoSession} backed by a git repository.
 */
export class GitHubVaultSession implements FlomoSession {
  readonly drafts: EditorDrafts
  private pendingSaves = 0
  private readonly store: TextStore
  private readonly cache?: VaultCache
  private cached: CachedVault | null = null
  // Keep only authenticated optional files, scoped to this open vault. A
  // shared cache may already contain another tab's later, unseen revision.
  private readonly documents = new WeakMap<FlomoVault, Pick<VaultFiles, 'todo' | 'tags'>>()
  private probe?: { header: GitHubFile; at: number }
  private generation = 0
  private readonly pending?: PendingEdits
  private readonly attachments?: PendingImages
  private unverified = false
  private restoreWarning = ''
  private readonly images = new Map<string, Promise<{ bytes: Uint8Array; mime: string }>>()
  private readonly autoSaveMs: number
  private manualTags: readonly string[] = []
  private readonly listeners = new Set<() => void>()
  private readonly repository: string
  private readonly media: ExternalMediaStore | null
  private mediaBusy = false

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

  private lastCheck = 0
  private retryDelay = 0

  private retryAt(error: unknown) {
    // Only transient failures should schedule background traffic. An explicit
    // retry or an online event can still check immediately.
    if (!isOffline(error) && !(error instanceof GitHubError && error.status >= 500)) return undefined
    this.retryDelay = Math.min(300_000, Math.max(30_000, this.retryDelay * 2))
    return Date.now() + this.retryDelay
  }

  private syncDue = 0
  private editorPending = false
  // One trailing check per open vault, even if several tabs finish together.
  // Locking, disconnecting or replacing a vault invalidates its generation.
  private checkQueuedFor?: number
  private autoSaveTimer: ReturnType<typeof setTimeout> | null = null

  /**
   * @param options - repository coordinates, token, debounce window and cache.
   */
  constructor(options: GitHubSessionOptions) {
    this.repository = `${options.owner}/${options.repo}`
    const scope = this.repository + '@' + (options.branch ?? '')
    this.drafts = new EditorDrafts(options.cache, scope)

    const connect = (token: string) => new GitHubContentsStore({
      token,
      owner: options.owner,
      repo: options.repo,
      ...(options.branch ? { branch: options.branch } : {}),
    })

    let inner = connect(options.token)
    if (options.cache) {
      this.cache = new VaultCache(options.cache, this.repository, options.branch)
      this.pending = new PendingEdits(options.cache, scope)
      this.attachments = new PendingImages(scope)
    }
    // Only acknowledged PUTs update the encrypted snapshot. Optimistic write
    // preconditions always come from the vault that supplied the edited text.
    this.store = {
      readText: async (path, previous) => {
        if (path === HEADER_FILE && options.renew) {
          const token = await options.renew()
          if (token) inner = connect(token)
        }
        return inner.readText(path, previous)
      },
      listDir: dir => inner.listDir(dir),
      readBlob: path => inner.readBlob(path),
      writeBlob: (...args) => inner.writeBlob(...args),
      deleteText: (...args) => inner.deleteText(...args),
      writeText: async (path, text, options) => {
        const generation = this.generation
        // An attachment can arrive while a preceding revision is flushing.
        if (this.attachments?.count && /^data\/\d{4}-\d{2}\.json$/.test(path)) {
          const vault = this.vault
          if (!vault) throw Error('保险库尚未解锁。')
          await this.flushImages(vault)
        }
        const sha = await inner.writeText(path, text, options)
        if (generation === this.generation && this.cache) {
          const file = { text: options.cacheText ?? text, sha }
          if (path === HEADER_FILE) {
            this.cached = { header: file, syncedAt: Date.now() }
            await this.cache.save({ ...this.cached, files: { months: {}, todo: null, tags: null } }, true)
          } else if (this.cached && !path.startsWith('data/parts/')) {
            await this.cache.written(this.cached.header, path, file)
          }
        }
        return sha
      },
    }
    this.media = options.media ?? null
    this.autoSaveMs = options.autoSaveMs ?? DEFAULT_AUTOSAVE_MS
    this.drafts.onRemoteSave = () => { void this.checkSync(true) }
    this.drafts.onEditorInput = () => {
      if (this.editorPending) this.scheduleAutoSave(15_000)
    }
  }

  /** @returns the repository slug, for display in the UI. */
  get slug(): string {
    return this.repository
  }

  /** Includes work that has not been decrypted yet, e.g. on the lock screen. */
  async hasLocalEdits(): Promise<boolean> {
    return this.drafts.hasLocalDrafts() || !!this.vault?.hasPendingWrites ||
      !!await this.pending?.hasStoredEdits().catch(() => true) ||
      !!await this.attachments?.hasStored().catch(() => true)
  }

  /**
   * Take ownership of an opened vault, wiring the media sink it should use.
   *
   * One place rather than five: every path that unlocks (password, recovery,
   * remembered key, re-initialization) must end up with the same media routing,
   * and missing one would silently keep putting new images in the repository.
   * @param vault - the vault that just opened.
   */
  private async adopt(vault: FlomoVault, generation = this.generation): Promise<void> {
    const [complete] = await Promise.all([this.pending?.restore(vault), this.attachments?.restore()])
    if (generation !== this.generation) return
    this.restoreWarning = complete === false ? '有待同步的本机副本无法解密，已保留原始密文。请核对保险库。' : ''
    await this.drafts.load(vault, vault.all())
    if (generation !== this.generation) return
    const cos = this.savedCos()
    if (cos) vault.attachMediaStore(createCosMediaStore(cos), cos.upload)
    else vault.attachMediaStore(this.media)
    this.unverified = false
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
    this.cancelAutoSave()
    this.pending?.clear()
    this.attachments?.clear()
    this.pendingSaves = 0
    this.generation++
    this.vault = null
    this.cached = null
    this.probe = undefined
    this.images.clear()
    void this.cache?.clear()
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
    if (patch.pendingMemoIds) patch.pendingMemoIds = stableList(this.snapshot.pendingMemoIds, patch.pendingMemoIds)
    const fields = Object.keys(patch) as (keyof SessionSnapshot)[]
    if (fields.every(field => Object.is(this.snapshot[field], patch[field]))) return
    this.snapshot = { ...this.snapshot, ...patch }
    for (const listener of this.listeners) listener()
  }

  /**
   * Rebuild the memo and tag views from the vault.
   * @param patch - additional snapshot fields to set alongside.
   */
  private syncFromVault(patch: Partial<SessionSnapshot> = {}, vault = this.vault): void {
    const prior = this.snapshot
    const memos = stableList(prior.memos, vault?.all() ?? [])
    // A body-only edit usually leaves every tag and its first spelling in
    // place. Avoid recounting and locale-sorting the full vocabulary then.
    const manual = stableList(this.manualTags, vault?.addedTags() ?? [])
    let tags = prior.tags
    if (manual !== this.manualTags || memos.length !== prior.memos.length || (memos !== prior.memos &&
      memos.some((memo, i) => {
        const old = prior.memos[i]!
        return memo !== old && !sameList(old.tags, memo.tags)
      }))) {
      this.manualTags = manual
      const stats = tagStats(memos)
      // Tags minted from the manager that no memo carries yet: appended with a
      // zero count so the sidebar, completion and the manager all agree on the
      // vocabulary. The loop also skips one that a memo started using since.
      const known = new Set(stats.map((stat) => tagKey(stat.tag)))
      for (const tag of manual) {
        const key = tagKey(tag)
        if (known.has(key)) continue
        known.add(key)
        stats.push({ tag, count: 0 })
      }
      if (stats.length !== tags.length || stats.some((s, i) => s.tag !== tags[i]!.tag || s.count !== tags[i]!.count)) tags = stats
    }
    const todos = stableList(prior.todos, vault?.todos() ?? [])
    this.update({ memos, tags, todos, pendingSync: !!vault?.hasPendingWrites || !!this.attachments?.count,
      pendingImages: this.attachments?.count ?? 0, pendingMemoIds: vault?.pendingMemoIds() ?? [],
      conflictCopies: vault?.conflictCopies ?? 0, todoTrash: stableList(prior.todoTrash, vault?.todoTrash() ?? []),
      canUndoTodos: vault?.canUndoTodos ?? false, trashed: stableList(prior.trashed, vault?.trashed() ?? []), ...patch })
  }

  /** {@inheritDoc FlomoSession.refresh} */
  async refresh(): Promise<void> {
    if (this.vault?.hasPendingWrites || this.pendingSaves) return
    const generation = ++this.generation
    this.attachments?.close()
    this.drafts.close()
    this.vault = null
    this.probe = undefined
    this.images.clear()
    this.syncFromVault({ status: 'probing', error: null, authFailed: false, preview: false, lastSyncAt: null,
      syncing: false, offline: false, lastSavedAt: null, recoveryCode: null, progress: '', startup: undefined, localIssue: '', syncIssue: '' })
    const cached = await this.cache?.read() ?? null
    if (generation !== this.generation) return
    this.cached = cached
    // With a complete snapshot even the password form can appear without waiting for GitHub.
    if (!cached?.files) {
      try {
        const header = await this.store.readText(HEADER_FILE)
        if (generation !== this.generation) return
        if (!header) {
          this.cached = null
          await this.cache?.clear()
          if (generation === this.generation) this.update({ status: 'empty' })
          return
        }
        this.probe = { header, at: Date.now() }
        this.cached = { header, syncedAt: null }
        await this.cache?.save(this.cached)
      } catch (error) {
        if (generation !== this.generation) return
        if (!cached || isAuthFailure(error)) {
          this.update({ status: 'error', error: describeError(error), authFailed: isAuthFailure(error) })
          return
        }
        this.update({ offline: true })
      }
    }
    if (generation !== this.generation) return
    const trust = loadTrust()
    if (trust) await this.open(trust.key, 'trust')
    else this.update({ status: 'locked' })
  }

  private async open(secret: string, mode: 'password' | 'code' | 'trust', options?: UnlockOptions, retry = false) {
    if (this.pendingSaves || (this.vault && !retry)) return
    const generation = ++this.generation
    this.lastCheck = Date.now()
    if (!retry) this.retryDelay = 0
    if (retry) this.unverified = true
    const start = performance.now()
    const current = () => generation === this.generation
    let lastReport = -Infinity
    const progress = (label: string, done: number, total: number) => {
      const now = performance.now()
      if (!current() || !total || now - lastReport < 100) return
      lastReport = now
      this.update({ progress: `${label} ${done}/${total}` })
    }
    const probe = this.probe
    this.probe = undefined
    const cached = this.cached
    const open = async (header: GitHubFile) => {
      try {
        return await (mode === 'password'
          ? FlomoVault.open(this.store, secret, header)
          : FlomoVault.openWithRecovery(this.store, secret, header))
      } catch (error) {
        if (mode === 'trust' && current()) clearTrust()
        throw error
      }
    }
    this.update({ status: retry ? 'unlocked' : mode === 'trust' ? 'probing' : 'unlocking',
      syncing: retry, error: null, retryAt: undefined,
      progress: mode === 'password' ? '正在派生密钥…' : '正在验证密钥…', authFailed: false })
    const remote = (probe && Date.now() - probe.at < 30000
      ? Promise.resolve(probe.header)
      : this.store.readText(HEADER_FILE))
      .then(header => ({ header }), (error: unknown) => ({ error }))

    let local = retry ? this.vault : null
    let readyMs: number | undefined
    let repair = !cached?.files
    try {
      if (!retry && cached?.files) {
        try {
          local = await open(cached.header)
          if (!current()) return
          await local.loadFiles(cached.files, (done, total) => {
            progress('正在解密本机笔记', done, total)
          })
          if (!current()) return
          await this.adopt(local, generation)
          if (!current()) return
          this.documents.set(local, { todo: cached.files.todo, tags: cached.files.tags })
          this.unverified = true
          if (mode !== 'trust') rememberUnlock(local.rawKeyBase64, options)
          readyMs = Math.round(performance.now() - start)
          this.syncFromVault({ status: 'unlocked', preview: false, syncing: true, localIssue: this.restoreWarning,
            lastSyncAt: cached.syncedAt, syncIssue: '', progress: '正在核对云端版本…' }, local)
        } catch (error) {
          // Never reuse ciphertext that failed authentication, even if its recorded SHA matches.
          if (error instanceof WrongPasswordError) {
            const result = await remote
            if ('error' in result || result.header?.text === cached.header.text) throw error
          }
          repair = true
          local = null
        }
      }
      const result = await remote
      if (!current()) return
      if ('error' in result) throw result.error
      const { header } = result
      if (!header || (cached && cached.header.text !== header.text)) {
        clearTrust()
        if (local && (local.hasPendingWrites || this.attachments?.count || this.drafts.hasLocalDrafts())) {
          this.update({ syncing: false, syncIssue: '云端保险库已移除或更换。为避免跨库写入，已暂停同步，请先备份本机笔记。', progress: '' })
          return
        }
        this.vault = null
        this.attachments?.close()
        this.drafts.close()
      }
      if (!header) {
        this.cached = null
        clearTrust()
        await this.cache?.clear()
        if (current()) this.syncFromVault({ status: 'empty', preview: false, syncing: false, progress: '' })
        return
      }
      if (cached && cached.header.text !== header.text) {
        // Another device reset the vault. Never authorize writes with the old key.
        local = null
        repair = true
        this.cached = { header, syncedAt: null }
        this.syncFromVault({ status: 'unlocking', preview: false, syncing: false })
        clearTrust()
        this.images.clear()
        await this.cache?.clear()
        if (!current()) return
      }
      const vault = local ?? await open(header)
      if (!current()) return
      this.update({ progress: '正在核对云端版本…' })
      const listing = await readVaultListing(this.store, this.documents.get(vault))
      if (!current()) return
      const months = Object.keys(listing.months).length
      const same = !!local && vault.matchesSnapshot(listing)
      let hits = months
      const syncedAt = Date.now()
      if (!same || !retry) {
        // The shared cache may be newer than the visible vault, especially
        // after another tab uploads. It is a download hint, not an authority.
        const hint = retry && !cached?.files ? await this.cache?.read() : cached
        if (!current()) return
        const previous = local && hint?.header.text === header.text ? hint.files : undefined
        const files = await readVaultFiles(this.store, previous, (done, total, n) => {
          hits = n
          progress('正在同步月份', done, total)
        }, listing)
        if (!current()) return
        if (!same) {
          await vault.loadFiles(files, (done, total) => {
            progress('正在解密笔记', done, total)
          }, !!local)
          if (!current()) return
          if (local) this.syncFromVault()
        }
        await this.cache?.save({ header, files, syncedAt }, !previous || (!retry && repair))
      }
      // Release the month ciphertext once the decrypted search corpus is ready.
      if (!current()) return
      this.documents.set(vault, { todo: listing.todo, tags: listing.tags })
      this.cached = { header, syncedAt }
      if (!local) {
        await this.adopt(vault, generation)
        if (!current()) return
        if (mode !== 'trust') rememberUnlock(vault.rawKeyBase64, options)
      }
      this.unverified = false
      if (vault.hasPendingWrites || !retry || this.snapshot.pendingSync) this.persistEdits(vault)
      const syncMs = Math.round(performance.now() - start)
      const patch: Partial<SessionSnapshot> = { status: 'unlocked', preview: false,
        syncing: false, offline: false, syncIssue: '', progress: '', lastSyncAt: syncedAt,
        startup: retry && this.snapshot.startup ? this.snapshot.startup : { readyMs: readyMs ?? syncMs, syncMs, months, hits } }
      this.lastCheck = syncedAt
      if (local) this.update(patch)
      else this.syncFromVault(patch)
      if (vault.hasPendingWrites || this.attachments?.count) await this.save()
      else {
        this.retryDelay = 0
        this.drafts.saved()
      }
    } catch (error) {
      if (!current()) return
      if (this.vault) {
        this.unverified = true
        this.update({ syncing: false, progress: '', offline: isOffline(error),
          authFailed: isAuthFailure(error), syncIssue: describeError(error), retryAt: this.retryAt(error) })
        return
      }
      const message = error instanceof WrongPasswordError
        ? mode === 'trust' ? null : mode === 'code' ? '恢复码与该保险库不匹配。' : error.message
        : describeError(error)
      this.syncFromVault({ status: 'locked', preview: false, syncing: false, progress: '',
        error: message, authFailed: isAuthFailure(error) })
    } finally {
      if (current()) await this.finishQueuedCheck()
    }
  }

  private finishQueuedCheck() {
    if (this.checkQueuedFor !== this.generation || this.pendingSaves || this.snapshot.syncing) return
    this.checkQueuedFor = undefined
    // A failed check already has a retry deadline or needs user intervention.
    if (!this.vault || this.unverified || this.snapshot.error || this.snapshot.syncIssue) return
    return this.checkSync(true)
  }

  async retrySync(): Promise<void> {
    if (!this.vault || this.snapshot.syncing || this.pendingSaves || !this.unverified) return
    await this.open(this.vault.rawKeyBase64, 'trust', undefined, true)
  }

  /** Debounce frequent focus events. Explicit requests and other tabs can bypass this. */
  async checkSync(force = false): Promise<void> {
    if (!this.vault || this.snapshot.authFailed) return
    if (!force && Date.now() < (this.snapshot.retryAt ?? this.lastCheck + 30_000)) return
    if (this.snapshot.syncing || this.pendingSaves) {
      if (force || !this.snapshot.syncing) this.checkQueuedFor = this.generation
      return
    }
    await this.open(this.vault.rawKeyBase64, 'trust', undefined, true)
  }

  /** {@inheritDoc FlomoSession.create} */
  async create(password: string, options?: UnlockOptions): Promise<void> {
    const generation = ++this.generation
    this.update({ status: 'unlocking', error: null })
    try {
      const { vault, recoveryCode } = await FlomoVault.create(this.store, password)
      if (generation !== this.generation) return
      await this.adopt(vault, generation)
      if (generation !== this.generation) return
      rememberUnlock(vault.rawKeyBase64, options)
      this.syncFromVault({ status: 'unlocked', error: null, authFailed: false, recoveryCode, lastSyncAt: Date.now() })
    } catch (error) {
      if (generation !== this.generation) return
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
    await this.open(password, 'password', options)
  }

  /** {@inheritDoc FlomoSession.unlockWithRecovery} */
  async unlockWithRecovery(code: string, options?: UnlockOptions): Promise<void> {
    await this.open(code, 'code', options)
  }

  async lock(): Promise<void> {
    const vault = this.vault
    if (!vault) return
    this.drafts.flushEditors()
    if (vault.hasPendingWrites && !this.pending) await this.save()
    const backedUp = await this.drafts.drain()
    if (vault !== this.vault) return
    if (!backedUp) throw new Error('草稿尚未写入本机。请先保存或复制保留内容，再锁定笔记。')
    if (vault.hasPendingWrites && (!this.pending || !await this.pending.ready)) {
      this.update({ localIssue: '仍有改动无法保存。请先备份或恢复同步，再锁定。' })
      return
    }
    if (vault !== this.vault) return
    clearTrust()
    if (loadTrust()) throw new Error('无法取消本机免密，请检查浏览器存储权限。')
    const generation = ++this.generation
    this.pendingSaves = 0
    this.cancelAutoSave()
    this.images.clear()
    this.vault = null
    this.attachments?.close()
    this.drafts.close()
    this.syncFromVault({ localSaving: false, status: 'probing', saving: false, syncing: false, syncIssue: '', localIssue: '',
      recoveryCode: null, error: null, authFailed: false, progress: '', lastSavedAt: null, startup: undefined })
    const cached = await this.cache?.read()
    if (generation !== this.generation) return
    if (cached) this.cached = cached
    this.update({ status: 'locked' })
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
      const generation = this.generation
      const { vault, recoveryCode } = await FlomoVault.reinitialize(this.store, password)
      // A brand-new vault, so nothing is expected to load; the previous shards
      // have been moved into the backup directory, which is why this does not
      // throw on ciphertext it cannot decrypt.
      if (generation !== this.generation) return
      await vault.loadAll()
      if (generation !== this.generation) return
      await this.adopt(vault, generation)
      if (generation !== this.generation) return
      rememberUnlock(vault.rawKeyBase64, options)
      this.syncFromVault({ status: 'unlocked', error: null, recoveryCode, lastSyncAt: Date.now() })
    } catch (error) {
      this.vault = null
      this.update({ status: 'locked', error: `重新初始化失败：${describeError(error)}` })
    }
  }

  private savedCos() {
    if (this.media) return null
    return this.drafts.preference<(CosConfig & { upload: boolean }) | null>('cos-v1', null)
  }

  /** Never expose a CAM key to React props, the session snapshot or WebConfig. */
  get cosLocation() {
    const config = this.vault && this.savedCos()
    if (!config) return null
    const { bucket, region, prefix, upload } = config
    return { bucket, region, prefix, upload }
  }

  async checkCos() {
    const cos = this.vault && this.savedCos()
    if (!cos) throw Error('请先配置腾讯云 COS。')
    await createCosMediaStore(cos).check()
  }

  /** A paused bucket remains available for older attachments. */
  async configureCos(input: CosConfig | 'pause' | 'resume' | null) {
    const vault = this.vault
    if (!vault || this.media) throw Error('请先解锁并停用其他对象存储。')
    if (this.mediaBusy || this.pendingSaves || this.snapshot.syncing) {
      throw Error('请等同步和图片处理完成后再修改。')
    }
    const previous = this.savedCos()
    const config = input && typeof input === 'object' ? cosConfig(input) : previous
    const sameLocation = config && previous && config.bucket === previous.bucket &&
      config.region === previous.region && config.prefix === previous.prefix
    // Expired credentials must be replaceable even when the first photo in
    // the queue cannot be uploaded. Never redirect that queue to another bucket.
    const rotating = sameLocation && input && typeof input === 'object'
    if (this.attachments?.count && !rotating) throw Error('还有图片待上传。可更新原桶密钥，切换存储位置请先完成同步。')
    this.mediaBusy = true
    try {
      if (!input) {
        if (!await this.drafts.savePrivatePreference('cos-v1', null)) {
          throw Error('本机配置已变化或无法移除，请刷新后重试。')
        }
        if (vault !== this.vault) return
        vault.attachMediaStore(null)
      } else {
        if (!config) throw Error('请先配置腾讯云 COS。')
        const store = createCosMediaStore(config)
        const upload = input !== 'pause'
        if (upload) {
          await store.check()
          if (vault !== this.vault) throw Error('保险库已关闭。')
          // External references have no bucket name. Avoid silently stranding
          // the old ones on a new device or when editing the endpoint.
          if (!sameLocation) {
            for (const ref of vault.imageRefs().filter(isExternalMediaRef)) {
              if (vault !== this.vault) throw Error('保险库已关闭。')
              try { await vault.openImagePayload(await store.get(ref)) }
              catch { throw Error('未能从这里读回已有对象存储图片。请核对原桶和目录，换桶前请先复制旧对象。') }
              if (!previous) break // On another device, test a sample without downloading the whole library.
            }
          }
        }
        if (vault !== this.vault || (!rotating && this.attachments?.count)) throw Error('保险库或待上传图片已变化，请重试。')
        if (!await this.drafts.savePrivatePreference('cos-v1', { ...config, upload })) {
          throw Error('本机无法保存加密配置，请检查浏览器存储权限和剩余空间。')
        }
        if (vault !== this.vault) return
        vault.attachMediaStore(store, upload)
      }
      this.update({ mediaRevision: (this.snapshot.mediaRevision ?? 0) + 1 })
      if (rotating && this.attachments?.count) void this.checkSync(true)
    } finally { this.mediaBusy = false }
  }

  repositoryImageCount() {
    return this.vault?.imageRefs().filter(ref => !isExternalMediaRef(ref)).length ?? 0
  }

  private migrationReady() {
    const vault = this.vault
    if (!vault || this.unverified || this.attachments?.count || this.snapshot.syncing || this.pendingSaves ||
        vault.hasPendingWrites || vault.conflictCopies) throw Error('请先完成同步并处理冲突，再迁移图片。')
    return vault
  }

  /** The backup step hands the confirmation UI a one-use operation bound to
   * that exact vault, its attachment routing and the backed-up note revisions. */
  async prepareMediaMigration(writer: ArchiveWriter) {
    const vault = this.migrationReady()
    if (this.mediaBusy) throw Error('正在处理图片，请稍后再试。')
    const versions = new Map<string, string>()
    const { memos, trashed, mediaRevision } = this.snapshot
    const ensureCurrent = () => {
      if (vault !== this.migrationReady() || memos !== this.snapshot.memos || trashed !== this.snapshot.trashed ||
          mediaRevision !== this.snapshot.mediaRevision) throw Error('笔记或图片设置已变化，请重新备份。')
    }
    this.mediaBusy = true
    try { await this.writeBackup(writer, versions) }
    finally { this.mediaBusy = false }
    writer.signal.throwIfAborted()
    ensureCurrent()
    let used = false
    return async (remove: boolean, report: (done: number, total: number) => void) => {
      if (used) throw Error('请重新备份后再迁移。')
      ensureCurrent()
      used = true
      return this.runMigration(remove, report, versions)
    }
  }

  /** {@inheritDoc FlomoSession.migrateMedia} */
  migrateMedia(onProgress?: (done: number, total: number) => void) {
    return this.runMigration(false, onProgress)
  }

  private async runMigration(remove: boolean, onProgress?: (done: number, total: number) => void,
    versions?: ReadonlyMap<string, string>) {
    if (this.mediaBusy) throw Error('正在处理图片，请稍后再试。')
    this.mediaBusy = true
    try { return await this.copyMedia(remove, onProgress, versions) }
    finally { this.mediaBusy = false }
  }

  private async copyMedia(remove: boolean, onProgress?: (done: number, total: number) => void,
    versions?: ReadonlyMap<string, string>) {
    const vault = this.migrationReady()
    const cos = this.savedCos()
    const media = cos?.upload ? createCosMediaStore(cos) : this.media
    if (!media) throw Error('请先启用对象存储。')
    const { memos, trashed } = this.snapshot
    const ensureCurrent = () => {
      if (vault !== this.migrationReady() || memos !== this.snapshot.memos || trashed !== this.snapshot.trashed) {
        throw Error('笔记已变化，原文件已保留，请重新备份。')
      }
    }

    const refs = vault.imageRefs().filter((ref) => !isExternalMediaRef(ref))
    if (cos && refs.length) await this.checkCos()
    const replacements = new Map<string, string>()
    const moved: Array<{ ref: string; sha: string }> = []
    let failed = 0

    for (const ref of refs) {
      ensureCurrent()
      try {
        const { bytes, sha } = await vault.readSealedMedia(ref)
        // An in-place recompression on another device need not change the note.
        if (versions && versions.get(ref) !== sha) throw Error('仓库图片在备份后已变化。')
        await vault.openImagePayload(bytes)
        // Stable on retry, distinct from existing pictures with the same basename.
        const hash = await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>)
        const name = 'm-' + Array.from(new Uint8Array(hash), n => n.toString(16).padStart(2, '0')).join('') + '.jpg'
        ensureCurrent()
        const target = await media.put(ref.split('/')[0]!, name, bytes)
        ensureCurrent()
        const copied = await media.get(target)
        if (bytes.length !== copied.length || !bytes.every((v, i) => v === copied[i])) throw Error('图片读回校验失败。')
        replacements.set(ref, target)
        moved.push({ ref, sha })
      } catch {
        ensureCurrent()
        failed += 1
      }
      onProgress?.(replacements.size + failed, refs.length)
    }

    if (failed) return { migrated: 0, failed, removed: 0 }
    let removed = 0
    if (replacements.size > 0) {
      ensureCurrent()
      this.mutate(current => current.rewriteMediaRefs(replacements))
      await this.save()
      if (vault !== this.vault || this.unverified || vault.hasPendingWrites || vault.conflictCopies || this.snapshot.error) {
        throw new Error('笔记尚未完全同步，请核对图片。原文件已保留。')
      }
      // Only after the refs are persisted: deleting first would leave the body
      // pointing at a file that no longer exists if the flush failed.
      if (remove) {
        const remaining = new Set(vault.imageRefs())
        const after = this.snapshot
        for (const item of moved) {
          if (vault !== this.vault || this.unverified || this.snapshot.memos !== after.memos ||
              this.snapshot.trashed !== after.trashed || this.snapshot.syncing || vault.hasPendingWrites) break
          if (!remaining.has(item.ref) && await vault.dropRepositoryMedia(item.ref, item.sha)) removed++
        }
      }
    }

    return { migrated: replacements.size, failed, removed }
  }

  /** {@inheritDoc FlomoSession.recompressMedia} */
  async recompressMedia(
    onProgress?: (done: number, total: number) => void,
  ): Promise<{ compressed: number; skipped: number; failed: number; savedBytes: number }> {
    if (this.mediaBusy) throw Error('正在处理图片，请稍后再试。')
    this.mediaBusy = true
    try { return await this.compressImages(onProgress) }
    finally { this.mediaBusy = false }
  }

  private async compressImages(onProgress?: (done: number, total: number) => void) {
    const vault = this.vault
    if (vault === null) throw new Error('请先解锁保险库。')

    if (this.unverified || this.attachments?.count) throw new Error('请在同步完成后压缩图片。')
    const refs = vault.imageRefs()
    let compressed = 0
    let skipped = 0
    let failed = 0
    let savedBytes = 0

    for (const ref of refs) {
      try {
        if (vault !== this.vault) break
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
            if (vault !== this.vault) break
            await vault.replaceImage(ref, prepared.bytes, prepared.mime)
            this.images.delete(ref)
            await this.cache?.putImage(ref, null)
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
    let externalBytes = 0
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
        const { bytes, mime } = await vault.openImagePayload(stored.bytes)
        storedBytes += stored.bytes.length
        if (isExternalMediaRef(ref)) externalBytes += stored.bytes.length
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
      externalBytes,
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
    this.persistEdits(this.vault)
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
    const vault = this.vault
    if (!vault) throw new Error('保险库尚未解锁。')
    const { ref, payload } = await vault.prepareAttachment(bytes, mime)
    if (vault !== this.vault) throw Error('笔记库已关闭。')
    if (!this.unverified && this.attachments && typeof navigator !== 'undefined' && navigator.onLine === false) {
      this.unverified = true
      this.update({ offline: true })
    }
    if (!this.unverified) {
      try {
        const uploaded = await vault.uploadAttachment(ref, payload)
        if (vault !== this.vault) throw Error('笔记库已关闭。')
        void this.cache?.putImage(uploaded, payload)
        return uploaded
      } catch (error) {
        if (!this.attachments || vault !== this.vault ||
          !(isOffline(error) || (error instanceof GitHubError && error.status >= 500))) throw error
        this.unverified = true
        this.update({ offline: isOffline(error), syncIssue: describeError(error), retryAt: this.retryAt(error) })
      }
    }
    if (!this.attachments) throw Error('上传图片需要联网，请在同步完成后重试。')
    // Never expose a reference to the editor until the local transaction commits.
    try { await this.attachments.put(vault, ref, payload) }
    catch { throw Error('暂时无法保存离线图片。请检查本机存储空间或联网后重新插入。') }
    if (vault !== this.vault) throw Error('笔记库已关闭。')
    this.update({ pendingSync: true, pendingImages: this.attachments.count })
    if (!this.unverified) void this.save()
    return ref
  }

  private async flushImages(vault: FlomoVault) {
    if (this.unverified) throw Error('请先核对云端版本。')
    await this.attachments?.flush(vault, async (ref, bytes) => this.cache?.putImage(ref, bytes))
    if (this.vault !== vault || this.unverified) throw Error('同步状态已变化。')
  }

  backup(writer: ArchiveWriter) {
    return this.writeBackup(writer)
  }

  private async writeBackup(writer: ArchiveWriter, versions?: Map<string, string>) {
    const vault = this.vault
    if (!vault) throw new Error('保险库尚未解锁。')
    const stars = this.drafts.preference<Bookmark[]>('node-stars', [])
    await vault.backup(writer, async ref => {
      if (vault !== this.vault) throw Error('保险库已关闭。')
      if (versions && !isExternalMediaRef(ref)) {
        const { bytes, sha } = await vault.readSealedMedia(ref)
        versions.set(ref, sha)
        return bytes
      }
      const waiting = await this.attachments?.read(vault, ref)
      if (waiting) return waiting
      // Online backups fetch the current remote bytes, even if an older
      // version of a recompressed image remains in this device's cache.
      return this.snapshot.offline ? await this.cache?.image(ref) ?? undefined : undefined
    })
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
    const vault = this.vault
    if (!vault) throw new Error('保险库尚未解锁。')
    const active = this.images.get(ref)
    if (active) return active
    const load = async () => {
      const waiting = await this.attachments?.read(vault, ref)
      if (waiting) return vault.openImagePayload(waiting)
      const payload = await this.cache?.image(ref)
      if (payload) {
        try { return await vault.openImagePayload(payload) } catch { /* Re-fetch corrupt data. */ }
      }
      const { bytes } = await vault.readStoredPayload(ref)
      const image = await vault.openImagePayload(bytes)
      if (this.images.get(ref) === request) void this.cache?.putImage(ref, bytes)
      return image
    }
    const request = load()
    this.images.set(ref, request)
    try { return await request } finally {
      if (this.images.get(ref) === request) this.images.delete(ref)
    }
  }

  /** {@inheritDoc FlomoSession.edit} */
  edit(id: string, content: string, legacyMode?: Memo['editorMode']): void {
    this.mutate((vault) => vault.edit(id, content, legacyMode))
  }

  async resolveConflict(copy: Memo, original?: Memo, content?: string) {
    if (this.snapshot.syncing || this.pendingSaves) throw Error('正在同步，请稍后重试。')
    if (content !== undefined) {
      for (const memo of [copy, original]) {
        if (!memo) continue
        const day = memo.tags.map(diaryDayOf).find(Boolean)
        for (const slot of ['memo:' + memo.id, ...(day ? ['diary:' + day] : [])]) {
          const draft = this.drafts.get(slot)
          if (draft && !draft.submitted && draft.value !== memo.content) throw Error('笔记有未提交的草稿，请先保存或取消编辑。')
        }
      }
    }
    this.mutate(vault => vault.resolveConflict(copy, original, content))
    if (original && content !== undefined) void this.drafts.rememberVersion(original.id, original.content)
    await this.save()
    if (this.vault?.hasPendingWrites && (!this.pending || !await this.pending.ready)) {
      throw Error('合并结果暂留在页面中，本机保存和同步均未成功。请先复制正文或重试同步。')
    }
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

  async receiveLearning(signal: AbortSignal) {
    const vault = this.vault
    if (!vault || this.unverified || signal.aborted) return
    const { receiveCloud } = await import('./learning-cloud.ts')
    if (this.vault !== vault || this.unverified) return
    return receiveCloud(this, vault, this.store, signal)
  }

  /** {@inheritDoc FlomoSession.importJson} */
  async importJson(text: string): Promise<string> {
    if (!this.vault) throw new Error('保险库尚未解锁。')
    const result = parseMemosJson(text)
    const { added, duplicates } = this.mutate(vault => vault.merge(result.memos))
    // Import is the one edit worth persisting eagerly: the user just handed us
    // a file and will expect it to be safe without waiting out the debounce.
    await this.save()
    return describeImportResult(added, duplicates, result)
  }

  /** A local failure must remain visible independently of the network state. */
  private persistEdits(vault: FlomoVault) {
    const task = this.pending?.persist(vault)
    if (!task) return
    if (vault.hasPendingWrites && !this.snapshot.localSaving) this.update({ localSaving: true })
    void task.then(ok => {
      if (vault !== this.vault || this.pending?.ready !== task) return
      if (ok && vault.hasPendingWrites) this.drafts.queued()
      const localIssue = ok ? this.restoreWarning : '未能在本机保存改动。请勿关闭页面，腾出浏览器存储空间或联网后重试。'
      if (this.snapshot.localIssue !== localIssue || this.snapshot.localSaving) this.update({ localIssue, localSaving: false })
      if (!ok && !this.unverified && vault.hasPendingWrites && !this.pendingSaves) void this.save()
    })
  }

  /** The editor already waited 2s for idle before committing its local revision. */
  queueEditorSave(): void {
    if (!this.vault?.hasPendingWrites) return
    this.editorPending = true
    const elapsed = this.drafts.lastEditAt ? Date.now() - this.drafts.lastEditAt : DIARY_SAVE_MS
    this.scheduleAutoSave(Math.max(0, 15_000 - elapsed))
  }

  private cancelAutoSave() {
    if (this.autoSaveTimer !== null) clearTimeout(this.autoSaveTimer)
    this.autoSaveTimer = null
    this.syncDue = 0
    this.editorPending = false
  }

  private scheduleAutoSave(delay = this.autoSaveMs): void {
    this.syncDue ||= (this.drafts.firstEditAt || Date.now()) + 60_000
    if (this.autoSaveTimer !== null) clearTimeout(this.autoSaveTimer)
    this.autoSaveTimer = setTimeout(() => {
      this.autoSaveTimer = null
      // If an earlier pause produced a local revision, the 60 s deadline
      // must include the latest valid input as well.
      if (this.editorPending && Date.now() >= this.syncDue) this.drafts.flushEditors()
      // A pending write may fail repeatedly even when reads succeed.
      // The foreground retry timer handles that case. Explicit saves still run.
      if ((this.snapshot.retryAt ?? 0) <= Date.now()) void this.save()
      else this.cancelAutoSave()
    }, Math.max(0, Math.min(delay, this.syncDue - Date.now())))
  }

  /** {@inheritDoc FlomoSession.save} */
  async save(): Promise<void> {
    const vault = this.vault
    if (!vault) return
    this.cancelAutoSave()
    if (!vault.hasPendingWrites && !this.attachments?.count) {
      // e.g. the author only changed trailing whitespace. There's no PUT to await.
      this.drafts.saved()
      return
    }
    if (this.unverified) {
      await this.pending?.ready
      if (this.snapshot.error && !this.snapshot.offline) await this.retrySync()
      return
    }
    this.pendingSaves++
    this.update({ saving: true })
    const revision = vault.remoteRevision
    try {
      if (this.attachments?.count) await this.flushImages(vault)
      await vault.flush()
      if (vault !== this.vault) return
      this.persistEdits(vault)
      this.retryDelay = 0
      this.drafts.notifySaved()
      if (!vault.hasPendingWrites) this.drafts.saved()
      const patch = {
        pendingSync: vault.hasPendingWrites || !!this.attachments?.count, pendingImages: this.attachments?.count ?? 0,
        pendingMemoIds: vault.pendingMemoIds(),
        ...(!this.unverified && { error: null, syncIssue: '', offline: false, retryAt: undefined }),
        lastSyncAt: Date.now(),
        authFailed: false,
        lastSavedAt: new Date().toISOString(),
      }
      // Ordinary acknowledgements must not rebuild every tag and feed row.
      if (vault.remoteRevision === revision) this.update(patch)
      else this.syncFromVault(patch)
      await this.pending?.ready
    } catch (error) {
      if (vault !== this.vault) return
      this.persistEdits(vault)
      this.unverified = !!this.cache
      const offline = isOffline(error) && !!this.pending
      this.syncFromVault({ offline, authFailed: isAuthFailure(error),
        retryAt: this.unverified ? this.retryAt(error) : undefined,
        syncIssue: this.unverified ? describeError(error) : '',
        error: offline ? null : '保存失败：' + describeError(error) })
      await this.pending?.ready
    } finally {
      if (vault === this.vault) {
        this.pendingSaves--
        this.update({ saving: this.pendingSaves > 0 })
        await this.finishQueuedCheck()
      }
    }
  }

  /** Stop the auto-save timer; call on unmount. */
  dispose(): void {
    this.generation++
    this.pendingSaves = 0
    this.images.clear()
    this.vault = null
    this.cached = null
    this.cache?.close()
    this.attachments?.close()
    this.drafts.close()
    this.cancelAutoSave()
    this.listeners.clear()
  }
}
