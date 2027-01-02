/**
 * The session seam that lets one set of components serve two very different
 * backends.
 *
 * The web app builds a session that talks to GitHub directly from the browser.
 * The DSH panel builds one that talks to its own host half over HTTP, because
 * there the PAT belongs to the host process and must never reach a page. Both
 * satisfy {@link FlomoSession}, so {@link FlomoApp} neither knows nor cares
 * which one it was handed.
 *
 * Snapshots are immutable and cached: `getSnapshot` must return a stable
 * reference between changes or React's `useSyncExternalStore` will spin.
 *
 * @module @flomo/ui/session
 */

import { GitHubError } from '@flomo/core'
import type { EditorDrafts } from './editor-drafts.ts'
import type {
  ArchiveWriter,
  Memo,
  TagAddResult,
  TagRemoveResult,
  TagStat,
  Todo,
  TodoPatch,
} from '@flomo/core'

/**
 * The fields a quick add can set in the same breath as the title — the
 * composer's chips and its expandable detail editor. Absent fields leave the
 * task's defaults, exactly as the plain `addTodo` does.
 */
export type TodoQuickFields = TodoPatch & { content: string }

export type TodoBatch =
  | { type: 'add'; rows: (TodoQuickFields & { subtasks?: string[] })[] }
  | { type: 'complete'; ids: string[] }
  | { type: 'edit'; ids: string[]; patch: TodoPatch }
  | { type: 'restore' | 'purge' | 'duplicate'; id: string }
  | { type: 'undo' }

/** Where the session currently is in its lifecycle. */
export type SessionStatus =
  /** Checking the remote for an existing vault. */
  | 'probing'
  /** Reachable, but no repository has been chosen yet. */
  | 'unconfigured'
  /** No vault yet — first run, offer to create one. */
  | 'empty'
  /** A vault exists and is waiting for a password. */
  | 'locked'
  /** Deriving the key. PBKDF2 at 600k iterations is deliberately slow. */
  | 'unlocking'
  /** Open and usable. */
  | 'unlocked'
  /** The remote is unreachable or misconfigured. */
  | 'error'

/** An immutable view of everything the UI renders from. */
export interface SessionSnapshot {
  status: SessionStatus
  /** A decrypted local preview allows reading and search while editing is paused. */
  preview?: boolean
  syncing?: boolean
  pendingSync?: boolean
  pendingMemoIds?: readonly string[]
  pendingImages?: number
  mediaRevision?: number
  localSaving?: boolean
  localIssue?: string
  conflictCopies?: number
  syncIssue?: string
  /** Earliest automatic check after a transient network or server failure. */
  retryAt?: number
  progress?: string
  lastSyncAt?: number | null
  startup?: { readyMs: number; syncMs: number; months: number; hits: number }
  memos: readonly Memo[]
  trashed?: readonly (Memo & { deletedAt: number })[]
  tags: readonly TagStat[]
  /**
   * The standalone TODO checklist, in stored order. Empty until the backend has
   * loaded one; a backend without todo support keeps it empty for good.
   */
  todos: readonly Todo[]
  todoTrash?: readonly Todo[]
  canUndoTodos?: boolean
  /** User-facing failure text, already localized. */
  error: string | null
  /** True while a save is in flight. */
  saving: boolean
  /** The network is unreachable. Cached sessions can still queue encrypted edits. */
  offline: boolean
  /** ISO timestamp of the last successful save. */
  lastSavedAt: string | null
  /**
   * True when the last failure was GitHub rejecting the token — expired, revoked
   * or simply wrong. Retrying cannot help; only a new token can, so the UI
   * renders an action banner instead of the usual retry button.
   */
  authFailed: boolean
  /**
   * The recovery code, present only in the window between creating a vault and
   * the user acknowledging it. It is never persisted anywhere.
   */
  recoveryCode: string | null
}

/** Options shared by the three ways into a vault. */
export interface UnlockOptions {
  /**
   * Remember the derived key on this device, so refreshes skip
   * the password gate. The password itself is never stored; where a host owns
   * its secrets (the DSH panel) the option is ignored.
   */
  remember?: boolean
  /** Applies only when remember is true. Defaults to three days. */
  trustDays?: 3 | 30 | 'always'
}

/** One MIME type's share of the stored images. */
export interface ImageStatsBucket {
  mime: string
  count: number
  /** Decrypted bytes, i.e. the picture itself. */
  bytes: number
}

/** What the notebook's images weigh right now, and what could still go. */
export interface ImageStats {
  /** Unique media refs found in memos (repository and bucket). */
  images: number
  /** Refs that could not be read; excluded from every byte total below. */
  failed: number
  /** Sum of decrypted image bytes. */
  originalBytes: number
  /** Sum of payload bytes as stored (JSON envelope + base64). */
  storedBytes: number
  /** Sealed bytes of the referenced images stored outside GitHub. */
  externalBytes: number
  /** Breakdown by current MIME type, largest first. */
  byMime: ImageStatsBucket[]
  /**
   * Trial encodes at other settings. `bytes` is the decrypted total if every
   * image were rewritten to the smaller of (current, trial); `savedBytes` is
   * what that takes off `originalBytes`.
   */
  estimates: Array<{ label: string; bytes: number; savedBytes: number }>
}

/** The contract {@link FlomoApp} drives. */
export interface FlomoSession {
  /** Web-only local drafts. A host that owns the key never sends it to its panel. */
  readonly drafts?: EditorDrafts
  subscribe(listener: () => void): () => void
  getSnapshot(): SessionSnapshot

  /** Create a new vault and return its recovery code via the snapshot. */
  create(password: string, options?: UnlockOptions): Promise<void>
  /** Open the existing vault with a password. */
  unlock(password: string, options?: UnlockOptions): Promise<void>
  /** Open the existing vault with the recovery code. */
  unlockWithRecovery(code: string, options?: UnlockOptions): Promise<void>
  /** Return to the password gate and revoke automatic unlock on this device. */
  lock?(): Promise<void>
  /**
   * Replace the vault with a new one under a new password.
   *
   * The way out of a vault nobody can open — a first initialization that went in
   * wrong, a password typed with an IME, a forgotten recovery code. Backends
   * that cannot rewrite their repository leave this undefined, and the gate
   * then does not offer the path at all.
   *
   * Implementations must preserve the old ciphertext somewhere recoverable (a
   * backup directory) rather than deleting it: the old password may still be the
   * only way back into notes that were written before the reset.
   * @param password - the new password.
   * @param options - whether to remember the new key on this device.
   */
  reinitialize?(password: string, options?: UnlockOptions): Promise<void>
  /**
   * Forget everything this device remembers about the vault: the trusted key,
   * the offline cache, drafts and queued edits. Does not change the repository.
   */
  resetLocal?(): void
  hasLocalEdits?(): Promise<boolean>
  /**
   * Move every image still in the repository into object storage.
   *
   * Verifies remote ciphertext before updating refs. The web UI offers
   * optional repository cleanup only after making an encrypted backup.
   *
   * Absent on backends that have no bucket to move pictures to.
   * @param onProgress - called after each image with the running count.
   * @returns how many moved and how many could not be read.
   */
  migrateMedia?(onProgress?: (done: number, total: number) => void): Promise<{
    migrated: number
    failed: number
  }>
  /**
   * Re-encode every stored image in place with the current encoder (WebP).
   *
   * Only images that come out meaningfully smaller are rewritten; refs and memo
   * text do not change. Works for repository and bucket images alike.
   * Absent on backends that do not own their images.
   * @param onProgress - called after each image with the running count.
   * @returns how many were rewritten, skipped or failed, and bytes saved.
   */
  recompressMedia?(onProgress?: (done: number, total: number) => void): Promise<{
    compressed: number
    skipped: number
    failed: number
    savedBytes: number
  }>
  /**
   * Measure the images as stored now and trial-encode a couple of alternatives.
   *
   * Read-only: nothing is written. Each non-GIF/SVG image is decrypted once and
   * re-encoded in a canvas for every estimate, so this is slower than its
   * output suggests on large notebooks.
   * Absent on backends that do not own their images.
   * @param onProgress - called after each image with the running count.
   * @returns totals, per-MIME breakdown and the estimate trials.
   */
  mediaStats?(onProgress?: (done: number, total: number) => void): Promise<ImageStats>
  /**
   * Add a tag to the vocabulary without writing it on a memo.
   *
   * An existing tag is a no-op that reports its stored spelling. The tag shows
   * up in `snapshot.tags` with count 0 until a memo uses it.
   * Absent on backends that only index tags from memo bodies.
   * @param tag - the typed name (`#` optional).
   * @returns the stored spelling and whether it was added.
   */
  addTag?(tag: string): TagAddResult
  /**
   * Delete a tag everywhere: strip it from every memo that carries it and drop
   * it from the hand-added vocabulary.
   * Absent on backends without a tag manager.
   * @param tag - the tag to delete (case-insensitive).
   * @returns how many memos changed and whether a listed entry was removed.
   */
  removeTag?(tag: string): TagRemoveResult
  /** Clear the just-created recovery code after the user has stored it. */
  dismissRecovery(): void
  /** Re-probe the remote, e.g. after fixing credentials. */
  refresh(): Promise<void>
  retrySync?(): Promise<void>
  /** Reconcile changes from another device without replacing the editor. */
  checkSync?(force?: boolean): Promise<void>
  /** A timer-triggered editor commit can be batched with subsequent edits. */
  queueEditorSave?(): void

  /**
   * Record a memo.
   *
   * The web session returns the created memo immediately. Async hosts publish
   * it through the snapshot when their round trip completes.
   */
  add(content: string, images?: string[], editorMode?: Memo['editorMode']): Memo | void
  /** Replace a memo's body. */
  edit(id: string, content: string, legacyMode?: Memo['editorMode']): void
  resolveConflict?(copy: Memo, original?: Memo, content?: string): Promise<void>
  /** Delete a memo. */
  remove(id: string): void
  restoreMemo?(id: string): boolean
  purgeMemo?(id: string): boolean
  /** Toggle or set a memo's pinned flag. */
  pin(id: string, pinned?: boolean): void

  /**
   * Encrypt one image, uploading it now or queuing it durably under its final ref.
   * @param bytes - the image bytes, already downscaled by the caller.
   * @param mime - the image's MIME type.
   * @returns the media ref to hand to {@link FlomoSession.add}.
   */
  addImage(bytes: Uint8Array, mime: string): Promise<string>
  /**
   * Fetch and decrypt one attached image.
   * @param ref - the media ref a memo carries.
   * @returns the image bytes and MIME type.
   */
  readImage(ref: string): Promise<{ bytes: Uint8Array; mime: string }>
  backup?(writer: ArchiveWriter): Promise<void>
  importBookmarks?(data: string): Promise<number>

  /**
   * Merge an exported document into the vault.
   *
   * Additive: memos whose id already exists are left alone, so importing a
   * backup over a live vault can never silently roll back newer edits.
   * @param text - the contents of an exported JSON file.
   * @returns a human-readable summary of what happened.
   */
  importJson(text: string): Promise<string>
  /** Optional encrypted delivery to the GitHub-backed vault. */
  receiveLearning?(signal: AbortSignal): Promise<{ connected: boolean; message: string } | undefined>

  /**
   * The standalone TODO checklist.
   *
   * Optional because only some backends carry it: the GitHub session keeps the
   * checklist in its own encrypted file, while the DSH panel's host protocol
   * does not speak todos yet, and a host without the methods should be able to
   * say so rather than stub five throwing functions. Views check for the
   * methods and show a pointer to the web app in their absence.
   */
  addTodo?(content: string, parentId?: string | null): void
  /**
   * Add a task with composer chips' fields baked in — one entry, one undo of
   * attention. Optional and separate from {@linkcode addTodo} so a backend can
   * support the plain row without the chips; the view hides what it cannot do.
   * Returns the stored task, so a batch creator (the AI splitter) can hang
   * subtasks off the new parent.
   */
  addTodoFields?(fields: TodoQuickFields, parentId?: string | null): Todo
  /** Rewrite a task's detail fields; null clears one. */
  updateTodo?(id: string, patch: TodoPatch): void
  /** Replace a task's title. */
  editTodo?(id: string, content: string): void
  /** Complete or reopen a task; omitted toggles. */
  toggleTodo?(id: string, done?: boolean): void
  /** Delete one task. */
  removeTodo?(id: string): void
  /** Demote a task under the sibling above it. */
  indentTodo?(id: string): void
  /** Promote a task to its parent's level. */
  outdentTodo?(id: string): void
  /** Swap a task with the sibling above (−1) or below (+1). */
  moveTodo?(id: string, dir: -1 | 1): void
  /** Move a task under another as its last child — the drag-onto landing. */
  moveTodoUnder?(id: string, parentId: string): void
  /** Reorder a task to sit directly before or after another task. */
  moveTodoBeside?(id: string, targetId: string, side: 'before' | 'after'): void
  /** Drop every completed task. */
  clearCompletedTodos?(): void
  batchTodos?(action: TodoBatch): void
  linkTodos?(memoId: string, day: string, selected: number[]): number

  /** Push pending changes now, bypassing the auto-save debounce. */
  save(): Promise<void>
}

/**
 * Turn an unknown thrown value into user-facing Chinese text.
 *
 * React error boundaries and `fetch` rejections hand back all sorts of shapes,
 * and the UI should never render `[object Object]`.
 * @param error - whatever was thrown.
 * @returns a readable message.
 */
export function describeError(error: unknown): string {
  if (error instanceof GitHubError) {
    if (error.status === 401) return 'GitHub 令牌无效：可能已过期或被撤销，请更换令牌。'
    if (error.status === 404) return '找不到该仓库：请检查用户名与仓库名，或令牌是否被授权访问它。'
  }
  if (error instanceof Error) {
    if (error.name === 'TypeError' && /fetch/i.test(error.message)) {
      return '网络请求失败，请检查网络连接后重试。'
    }
    return error.message
  }
  if (typeof error === 'string') return error
  return '发生了未知错误。'
}
