/**
 * The vault: password-derived key, monthly shards, and the memo operations the
 * UI and the DSH plugin both drive.
 *
 * Layout inside the (private) repository:
 *
 * ```
 * vault.json          KDF params + a sealed known plaintext — safe to publish
 * todo.json           the TODO checklist, sealed under the vault key
 * data/2025-06.json   one month of memos, sealed under the vault key
 * data/2025-07.json   v2 split envelope or v3 authenticated group index
 * data/parts/2025-07/<revision>/0.part   immutable encrypted groups and pieces
 * ```
 *
 * `vault.json` holds no secrets. The salt and iteration count are public by
 * design, and the `check` field is a known string sealed under the key, which
 * is how a wrong password is reported as such without there being any password
 * hash to attack.
 *
 * There is deliberately no index file listing the shards: the month list comes
 * from a directory listing, so two devices writing different months never fight
 * over a shared mutable file.
 *
 * @module @flomo/core/vault
 */

import {
  DecryptError,
  bytesToBase64,
  createVault,
  deriveRawKey,
  importVaultKey,
  isKdfParams,
  isSealed,
  openBytes,
  randomBytes,
  rawKeyFromRecoveryCode,
  sealBytes,
  open as openSealed,
  seal,
  CHECK_PLAINTEXT,
} from './crypto.ts'
import { GitHubConflictError, GitHubError, type GitHubDirEntry, type GitHubFile } from './github.ts'
import { DATA_DIR, VaultHeaderError, archiveParts, openMonth, readMonth, retireParts, writeMonth, type MonthRevision } from './shard-storage.ts'
import { EXTERNAL_MEDIA_PREFIX, isExternalMediaRef } from './r2.ts'
import type { ExternalMediaStore } from './r2.ts'
import { findTodo, indentTodoAt, insertTodoAt, moveTodoAt, outdentTodoAt, parseTodoDocument, parseTodoPlain, removeTodoAt, reorderTodoAt, reparentTodoAt, setTodoDone, collectCompleted, flattenTodos, insertAfterTodoAt, reopenAncestors, TODO_FILE, updateTodoAt } from './todos.ts'
import { occurrenceDate, sourceRow, todoLinks } from './todo-schedule.ts'
import type { TodoDocument } from './todos.ts'
import { dayOf, monthOf } from './time.ts'
import { archivedMediaName, mapMemoImages, storedImage, type ArchiveWriter } from './archive.ts'
import { TAGS_FILE, deleteTag, normaliseTagName, parseTags, tagKey, tagNameProblem } from './tags.ts'
import type { Memo, ShardIndex, Todo, TodoPatch, VaultHeader } from './types.ts'

export interface VaultChanges {
  memos: { id: string; before: Memo | null; after: Memo | null }[]
  tags?: { before: string[]; after: string[] }
  todos?: { before: Todo[]; after: Todo[] }
}

function equal(a: unknown, b: unknown): boolean {
  return a === b || JSON.stringify(a) === JSON.stringify(b)
}

export { DATA_DIR, VaultHeaderError }

/** Directory holding encrypted media, sharded one day per subdirectory. */
export const MEDIA_DIR = 'media'
const TRASH_TTL = 30 * 86400000

/** Longest image side accepted from paste or file pick, in pixels. */
export const MEDIA_MAX_EDGE = 2048

/** Filename of the vault header. */
export const HEADER_FILE = 'vault.json'

/**
 * The storage surface the vault needs. {@link GitHubContentsStore} satisfies it;
 * tests use an in-memory implementation.
 */
export interface TextStore {
  readText(path: string, previous?: GitHubFile | null): Promise<GitHubFile | null>
  writeText(
    path: string,
    text: string,
    options: {
      sha?: string
      message: string
      /** Complete ciphertext for the local month cache after a multipart PUT. */
      cacheText?: string
    },
  ): Promise<string>
  listDir(dir: string): Promise<GitHubDirEntry[]>
  /**
   * Delete a file.
   *
   * Required by {@link FlomoVault.reinitialize}. Also used for best-effort
   * cleanup of superseded month parts after a successful replacement.
   */
  deleteText?(path: string, options: { sha: string; message: string }): Promise<void>
  /** Media support. Omitted by simple stores; the vault reads media only when asked. */
  readBlob?(path: string): Promise<{ bytes: Uint8Array; sha: string } | null>
  writeBlob?(path: string, bytes: Uint8Array, options: { sha?: string; message: string }): Promise<string>
}

/** A complete encrypted load. Missing optional documents are recorded explicitly. */
export interface VaultFiles {
  months: Record<string, GitHubFile>
  todo: GitHubFile | null
  tags: GitHubFile | null
}

export type LoadProgress = (done: number, total: number, hits: number) => void

/** Bound both the number of live requests and the peak working set during decryption. */
async function mapMonths<T>(months: string[], task: (month: string) => Promise<T>): Promise<T[]> {
  let next = 0
  const results: T[] = []
  async function worker() {
    while (next < months.length) {
      const i = next++
      try {
        results[i] = await task(months[i]!)
      } catch (error) {
        next = months.length
        throw error
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(4, months.length) }, worker))
  return results
}

/** Always re-list: a deleted month must disappear even when all other SHAs match.
 * A foreground check can stop here without even reading local ciphertext. */
export async function readVaultListing(store: TextStore, previous?: Pick<VaultFiles, 'todo' | 'tags'>) {
  const [entries, todo, tags] = await Promise.all([
    store.listDir(DATA_DIR), store.readText(TODO_FILE, previous?.todo), store.readText(TAGS_FILE, previous?.tags),
  ])
  const months = Object.fromEntries(entries.filter(e => /^\d{4}-\d{2}\.json$/.test(e.name))
    .map(e => [e.name.slice(0, 7), e]))
  return { months, todo, tags }
}

type Listing = Awaited<ReturnType<typeof readVaultListing>>

export async function readVaultFiles(
  store: TextStore, cached?: VaultFiles, progress?: LoadProgress, listing?: Listing,
): Promise<VaultFiles> {
  const { months: files, todo, tags } = listing ?? await readVaultListing(store, cached)
  const months = Object.keys(files).sort().reverse()
  let done = 0
  let hits = 0
  progress?.(0, months.length, 0)
  const pairs = await mapMonths(months, async month => {
    const entry = files[month]!
    const previous = cached?.months[month]
    const hit = !!entry.sha && previous?.sha === entry.sha
    const file = hit ? previous : await readMonth(store, month, previous)
    if (!file) throw new VaultHeaderError(`分片 ${entry.name} 已变更，请重新同步。`)
    if (hit) hits++
    progress?.(++done, months.length, hits)
    return [month, file] as const
  })
  return { months: Object.fromEntries(pairs), todo, tags }
}

/**
 * Reconcile two copies of one memo made on different devices.
 *
 * The text is whichever copy was edited last. The trash is applied on top, but
 * only when the memo was moved there after that last edit: an edit made after
 * the other device's delete brings the memo back, with the edit, and a delete
 * made after the other device's edit keeps that edit in the trash for a
 * restore to find. Ties go to the remote copy — the committed state, and on a
 * tie usually housekeeping that leaves the timestamp alone.
 * @param mine - this device's copy.
 * @param remote - the other device's.
 * @returns the copy to keep.
 */
function mergeMemos(mine: Memo, remote: Memo): Memo {
  const mineEdited = Date.parse(mine.updatedAt)
  const remoteEdited = Date.parse(remote.updatedAt)
  const body = remoteEdited >= mineEdited ? remote : mine
  const trashed = Math.max(mine.deletedAt ?? 0, remote.deletedAt ?? 0)
  if (trashed > Math.max(mineEdited, remoteEdited)) return { ...body, deletedAt: trashed }
  const active: Memo = { ...body }
  delete active.deletedAt
  return active
}

/**
 * Whether a failed write says nothing about the file it was writing.
 *
 * Offline, a deadline, a bad token or an exhausted quota would fail the next
 * file the same way, so a flush stops instead of waiting each one out. A
 * conflict, an oversized shard or a malformed file is about *that* file; the
 * others still deserve their turn.
 * @param error - what a write threw.
 * @returns true when the remaining writes should not be attempted.
 */
function aboutTheConnection(error: unknown): boolean {
  if (error instanceof GitHubConflictError) return false
  if (!(error instanceof GitHubError)) return true
  const { status } = error
  return status === 0 || status === 401 || status === 403 || status === 429 || status >= 500
}

/** Raised when a vault already exists where one was about to be created. */
export class VaultExistsError extends Error {
  override readonly name: string = 'VaultExistsError'
}

/** Raised by {@link FlomoVault.open} when the password does not authenticate. */
export class WrongPasswordError extends Error {
  override readonly name: string = 'WrongPasswordError'

  constructor() {
    super('密码不正确。')
  }
}

/**
 * Parse and validate a `vault.json` payload.
 * @param text - the raw file text.
 * @returns the validated header.
 * @throws {VaultHeaderError} when the shape is wrong.
 */
function parseHeader(text: string): VaultHeader {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new VaultHeaderError('vault.json 不是合法 JSON。')
  }
  const candidate = parsed as Partial<VaultHeader>
  if (candidate.v !== 1 || !isKdfParams(candidate.kdf) || !isSealed(candidate.check)) {
    throw new VaultHeaderError('vault.json 结构无法识别，可能来自不兼容的版本。')
  }
  return {
    v: 1,
    kdf: candidate.kdf,
    check: candidate.check,
    createdAt: typeof candidate.createdAt === 'string' ? candidate.createdAt : new Date().toISOString(),
  }
}

/** Result of adding a tag in the tag manager. */
export interface TagAddResult {
  /** The stored spelling (existing one when nothing was added). */
  tag: string
  /** False when the tag already existed on a memo or in the vocabulary. */
  added: boolean
}

/** Result of deleting a tag everywhere. */
export interface TagRemoveResult {
  /** The spelling that was deleted. */
  tag: string
  /** How many memos had the tag removed from their body. */
  memos: number
  /** Whether a hand-added, unused tag entry was dropped as well. */
  listed: boolean
}

/** Result of creating a vault: the instance plus the one-time recovery code. */
export interface CreatedVault {
  vault: FlomoVault
  /** Base64 of the raw key. Show once; it is the only password-loss escape hatch. */
  recoveryCode: string
}

/** Result of {@link FlomoVault.reinitialize}. */
export interface ReinitializedVault extends CreatedVault {
  /** How many files were moved into {@link ReinitializedVault.archiveDir}. */
  archived: number
  /** Repository directory that now holds the previous vault's ciphertext. */
  archiveDir: string
}

/**
 * Name an archive directory so repeated resets never collide and sort in time
 * order: `20261022-090134` (UTC, second resolution).
 * @param now - the instant to stamp.
 * @returns the stamp.
 */
function archiveStamp(now: Date): string {
  return now.toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15)
}

/** An unlocked vault bound to one repository. */
export class FlomoVault {
  private readonly store: TextStore
  private readonly header: VaultHeader
  private readonly key: CryptoKey
  private readonly rawKey: Uint8Array
  private memos = new Map<string, Memo>()
  private sortedMemos?: Memo[]
  // References to the immutable, acknowledged records. An unchanged month
  // reuses its existing objects, including their in-memory search index.
  private readonly shardRevisions = new Map<string, MonthRevision & { memos: Memo[] }>()
  // A later edit to the same month must survive an earlier, slower upload.
  private readonly dirty = new Map<string, number>()
  private readonly originals = new Map<string, Memo | null>()
  private baseTags: string[] = []
  private baseTodos: Todo[] = []
  private todoConflicts = 0
  get conflictCopies() {
    let count = this.todoConflicts
    for (const memo of this.memos.values()) if (memo.conflictOf && memo.deletedAt === undefined) count++
    return count
  }
  /** Incremented when a rejected PUT causes a remote merge during flush. */
  remoteRevision = 0

  private changeMemo(id: string, value: Memo | null): void {
    const old = this.memos.get(id)
    if (!old && !value) return
    if (!this.originals.has(id)) this.originals.set(id, old ?? null)
    const month = monthOf((value ?? old!).createdAt)
    if (value) this.memos.set(id, value)
    else this.memos.delete(id)
    this.sortedMemos = undefined
    this.dirty.set(month, (this.dirty.get(month) ?? 0) + 1)
  }
  /** The standalone checklist, in stored order; open tasks first, new at the top. */
  private todoItems: Todo[] = []
  private removedTodos: Todo[] = []
  private todoHistory: { active: Todo[]; removed: Todo[] }[] = []
  private checkBatch?: { before?: Todo[] }
  private todoSha: string | null = null
  private todosDirty = false
  /**
   * Tags minted from the tag manager that no memo carries (yet).
   *
   * Tags normally exist only as an index over memo bodies, which left no way
   * to create one ahead of use or to keep one after its last memo was edited.
   * This list is that vocabulary's spare part; it rides in its own sealed
   * `tags.json` so an older reader simply ignores it.
   */
  private manualTags: string[] = []
  private tagsSha: string | null = null
  private tagsDirty = false
  /** Serializes writes so two saves can never interleave their round trips. */
  private writeChain: Promise<void> = Promise.resolve()
  /**
   * Object storage for media, when the reader configured it.
   *
   * Null keeps the original behaviour — ciphertext in the repository — which is
   * what every vault opened before this setting existed must keep doing.
   */
  private externalMedia: ExternalMediaStore | null = null

  private constructor(store: TextStore, header: VaultHeader, key: CryptoKey, rawKey: Uint8Array) {
    this.store = store
    this.header = header
    this.key = key
    this.rawKey = rawKey
  }

  /**
   * Route new media to object storage instead of the repository.
   *
   * Called by the session after unlock, so it does not have to thread through
   * the three static openers. Existing refs keep resolving to the repository
   * either way, which is what makes switching storage safe mid-notebook.
   * @param store - the media sink, or null to go back to the repository.
   */
  attachMediaStore(store: ExternalMediaStore | null): void {
    this.externalMedia = store
  }

  /**
   * The raw vault key, base64 — byte-for-byte what the recovery code encodes.
   *
   * Exposed so a UI can offer device trust (remember the *derived key*, never
   * the password) without deriving all over again. An unlocked vault can
   * already read every note, so this discloses nothing new to its holder.
   */
  get rawKeyBase64(): string {
    return bytesToBase64(this.rawKey)
  }

  /** Local editor backups use the unlocked vault key and never enter a shard. */
  async sealDraft(slot: string, text: string): Promise<string> {
    return JSON.stringify(await seal(this.key, JSON.stringify({ slot, text })))
  }

  async openDraft(slot: string, data: string): Promise<string> {
    const envelope: unknown = JSON.parse(data)
    if (!isSealed(envelope)) throw new Error('草稿格式无效')
    const draft = JSON.parse(await openSealed(this.key, envelope))
    if (draft?.slot !== slot || typeof draft.text !== 'string') throw new Error('草稿不匹配')
    return draft.text
  }

  /**
   * Create a brand-new vault in an empty repository.
   * @param store - the backing repository.
   * @param password - the chosen password.
   * @param iterations - PBKDF2 work factor; override only for tests.
   * @returns the vault and its recovery code.
   * @throws {VaultExistsError} when `vault.json` is already there.
   */
  static async create(
    store: TextStore,
    password: string,
    iterations?: number,
  ): Promise<CreatedVault> {
    if (await store.readText(HEADER_FILE)) {
      throw new VaultExistsError('该仓库已存在 vault.json，请改用「打开已有保险库」。')
    }
    const minted = await createVault(password, iterations)
    const header: VaultHeader = {
      v: 1,
      kdf: minted.params,
      check: minted.check,
      createdAt: new Date().toISOString(),
    }
    await store.writeText(HEADER_FILE, `${JSON.stringify(header, null, 2)}\n`, {
      message: 'flomo: create vault',
    })
    return {
      vault: new FlomoVault(store, header, minted.key, minted.raw),
      recoveryCode: minted.recoveryCode,
    }
  }

  /**
   * Derive the key and prove it against the header's check value.
   * @param store - the backing repository.
   * @param rawKey - the derived (or recovered) raw key bytes.
   * @param header - the parsed header.
   * @returns an unlocked vault.
   * @throws {WrongPasswordError} when the check value does not authenticate.
   */
  private static async finishOpen(
    store: TextStore,
    rawKey: Uint8Array,
    header: VaultHeader,
  ): Promise<FlomoVault> {
    const key = await importVaultKey(rawKey)
    try {
      const probe = await openSealed(key, header.check)
      if (probe !== CHECK_PLAINTEXT) throw new DecryptError()
    } catch {
      throw new WrongPasswordError()
    }
    return new FlomoVault(store, header, key, rawKey)
  }

  /**
   * Read the header and unlock with a password.
   * @param store - the backing repository.
   * @param password - the user's password.
   * @returns an unlocked vault.
   * @throws {VaultHeaderError} when the repository holds no usable vault.
   * @throws {WrongPasswordError} when the password is wrong.
   */
  static async open(store: TextStore, password: string, headerFile?: GitHubFile): Promise<FlomoVault> {
    const file = headerFile ?? await store.readText(HEADER_FILE)
    if (!file) throw new VaultHeaderError('仓库里没有 vault.json。')
    const header = parseHeader(file.text)
    const raw = await deriveRawKey(password, header.kdf)
    return FlomoVault.finishOpen(store, raw, header)
  }

  /**
   * Unlock with the recovery code instead of the password.
   * @param store - the backing repository.
   * @param recoveryCode - base64 of the raw 32-byte key.
   * @returns an unlocked vault.
   * @throws {WrongPasswordError} when the code does not match this vault.
   */
  static async openWithRecovery(
    store: TextStore,
    recoveryCode: string,
    headerFile?: GitHubFile,
  ): Promise<FlomoVault> {
    const file = headerFile ?? await store.readText(HEADER_FILE)
    if (!file) throw new VaultHeaderError('仓库里没有 vault.json。')
    const header = parseHeader(file.text)
    return FlomoVault.finishOpen(store, rawKeyFromRecoveryCode(recoveryCode), header)
  }

  /**
   * Check whether a repository already holds a vault.
   * @param store - the backing repository.
   * @returns true when `vault.json` exists.
   */
  static async exists(store: TextStore): Promise<boolean> {
    return (await store.readText(HEADER_FILE)) !== null
  }

  /**
   * Replace the repository's vault with a brand-new one.
   *
   * This is the escape hatch for a first initialization that went wrong — a
   * password typed into the wrong field, an IME swallowing a character — where
   * nobody knows the key any more and there is nothing to lose yet.
   *
   * It is deliberately **not** a delete: every existing shard, and `todo.json`,
   * is first copied into `data/bak-<timestamp>/` and only then removed from its
   * live path, so the old ciphertext stays in the repository for anyone who
   * still has the old password or recovery code. The header is replaced last,
   * with the sha it was read under, so a race with another device surfaces as a
   * conflict instead of silently clobbering a vault that was just created.
   * @param store - the backing repository.
   * @param password - the password for the new vault.
   * @param iterations - PBKDF2 work factor; override only for tests.
   * @param now - reference instant for the archive directory name.
   * @returns the new vault, its recovery code, and what was archived.
   * @throws {VaultHeaderError} when there is no vault to replace.
   * @throws when the backing store cannot delete files.
   */
  static async reinitialize(
    store: TextStore,
    password: string,
    iterations?: number,
    now: Date = new Date(),
  ): Promise<ReinitializedVault> {
    const file = await store.readText(HEADER_FILE)
    if (!file) throw new VaultHeaderError('仓库里没有 vault.json，无法重新初始化。')
    if (store.deleteText === undefined) {
      throw new Error('当前存储不支持删除文件，无法重新初始化保险库。')
    }

    const archiveDir = `${DATA_DIR}/bak-${archiveStamp(now)}`
    const archivedFiles: Array<{ path: string; name: string }> = [
      { path: TODO_FILE, name: 'todo.json' },
      { path: TAGS_FILE, name: 'tags.json' },
    ]
    for (const entry of await store.listDir(DATA_DIR)) {
      if (/^\d{4}-\d{2}\.json$/.test(entry.name)) {
        archivedFiles.push({ path: entry.path, name: entry.name })
      }
    }

    let archived = 0
    for (const item of archivedFiles) {
      const original = await store.readText(item.path)
      if (!original) continue
      const parts = item.path.startsWith(DATA_DIR + '/')
        ? await archiveParts(store, original, item.name.slice(0, 7), archiveDir) : []
      // Copy first, delete second: at no instant does the ciphertext exist in
      // neither place, so a failed run leaves something to recover from.
      await store.writeText(`${archiveDir}/${item.name}`, original.text, {
        message: `flomo: archive ${item.name}`,
      })
      await store.deleteText(item.path, {
        sha: original.sha,
        message: `flomo: archive ${item.name} (reinitialize)`,
      })
      await retireParts(store, parts)
      archived += 1
    }

    const minted = await createVault(password, iterations)
    const header: VaultHeader = {
      v: 1,
      kdf: minted.params,
      check: minted.check,
      createdAt: now.toISOString(),
    }
    await store.writeText(HEADER_FILE, `${JSON.stringify(header, null, 2)}\n`, {
      sha: file.sha,
      message: 'flomo: reinitialize vault',
    })

    return {
      vault: new FlomoVault(store, header, minted.key, minted.raw),
      recoveryCode: minted.recoveryCode,
      archived,
      archiveDir,
    }
  }

  /** @returns the public header, safe to display in a settings panel. */
  get publicHeader(): VaultHeader {
    return this.header
  }

  /** @returns the shard directory name. */
  get dataDir(): string {
    return DATA_DIR
  }

  /**
   * Decrypt every shard in the repository into memory.
   *
   * Personal note volumes are small enough that loading everything up front is
   * simpler and faster than a lazy per-month scheme, and it makes global search
   * and tag aggregation trivially correct.
   * @returns how many memos were loaded.
   */
  async loadAll(progress?: LoadProgress): Promise<number> {
    return this.loadFiles(await readVaultFiles(this.store, undefined, progress))
  }

  pendingMemoIds(): string[] { return [...this.originals.keys()] }

  /** Only modified records and their common ancestors go into the encrypted local queue. */
  pendingChanges(): VaultChanges {
    return {
      memos: [...this.originals].map(([id, before]) => ({ id, before, after: this.memos.get(id) ?? null })),
      ...(this.tagsDirty && { tags: { before: this.baseTags, after: [...this.manualTags] } }),
      ...(this.todosDirty && { todos: { before: this.baseTodos, after: [...this.todoItems, ...this.removedTodos] } }),
    }
  }

  /** Replay against an authenticated snapshot, including edits made while it was downloading. */
  applyChanges(changes: VaultChanges): void {
    for (const { id, before, after } of changes.memos) {
      const current = this.memos.get(id) ?? null
      if (equal(current, after) || equal(before, after)) continue
      if (equal(current, before)) {
        this.changeMemo(id, after)
        continue
      }
      // Never delete a remote edit or resurrect a purged note merely because it was pinned.
      if (!after || (!current && before?.content === after.content)) continue
      if (current && before && (current.content === before.content || after.content === before.content ||
          current.content === after.content) && equal(before.images, after.images)) {
        const body = current.content === before.content ? after : current
        if (before.deletedAt !== current.deletedAt || before.deletedAt !== after.deletedAt) {
          const resolved = mergeMemos(after, current)
          if (!equal(current, resolved)) this.changeMemo(id, resolved)
          continue
        }
        const merged = { ...body, pinned: after.pinned === before.pinned ? current.pinned : after.pinned,
          deletedAt: after.deletedAt === before.deletedAt ? current.deletedAt : after.deletedAt }
        if (before.conflictOf && (!after.conflictOf || !current.conflictOf)) delete merged.conflictOf
        if (!merged.pinned) delete merged.pinned
        if (!merged.deletedAt) delete merged.deletedAt
        if (!equal(current, merged)) this.changeMemo(id, merged)
        continue
      }
      // A lost PUT response can replay an already accepted copy. Do not duplicate it.
      if ([...this.memos.values()].some(m => m.createdAt === after.createdAt &&
          m.updatedAt === after.updatedAt && m.content === after.content && equal(m.images, after.images))) continue
      const copy = { ...after, id: this.newId(), conflictOf: after.conflictOf ?? id }
      this.changeMemo(copy.id, copy)
    }
    if (changes.tags) {
      const { before, after } = changes.tags
      const tags = this.manualTags.filter(tag => !before.includes(tag) || after.includes(tag))
      for (const tag of after) {
        if (!before.includes(tag) && !tags.some(t => tagKey(t) === tagKey(tag))) tags.push(tag)
      }
      if (!equal(tags, this.manualTags)) {
        this.manualTags = tags
        this.tagsDirty = true
      }
    }
    if (changes.todos) {
      const { before, after } = changes.todos
      const remote = [...this.todoItems, ...this.removedTodos]
      if (equal(remote, after) || equal(before, after)) return
      const items = equal(remote, before) ? after : this.mergeTasks(before, after, remote)
      if (equal(remote, items)) return
      this.todoItems = reopenAncestors(items.filter(task => !task.removed))
      this.removedTodos = items.filter(task => task.removed)
      this.todosDirty = true
    }
  }

  private mergeTasks(before: Todo[], after: Todo[], remote: Todo[]): Todo[] {
    const base = new Map(before.map(t => [t.id, t]))
    const cloud = new Map(remote.map(t => [t.id, t]))
    const result: Todo[] = []
    const copy = (t: Todo): Todo => ({ ...t, id: this.newId(),
      ...(t.children && { children: t.children.map(copy) }) })
    for (const local of after) {
      const prior = base.get(local.id)
      const other = cloud.get(local.id)
      cloud.delete(local.id)
      if (equal(prior, local)) {
        if (other) result.push(other)
      } else if (equal(prior, other) || equal(local, other)) result.push(local)
      else {
        if (other) result.push(other)
        result.push(copy(local))
        this.todoConflicts++
      }
    }
    for (const [id, task] of cloud) if (!equal(base.get(id), task)) result.push(task)
    return result
  }

  /** Compare against this instance's confirmed versions, not another tab's cache. */
  matchesSnapshot(files: VaultFiles | Listing): boolean {
    return this.shardRevisions.size === Object.keys(files.months).length &&
      Object.entries(files.months).every(([month, file]) => !!file.sha && this.shardRevisions.get(month)?.sha === file.sha) &&
      (files.todo ? !!files.todo.sha && files.todo.sha === this.todoSha : this.todoSha === null) &&
      (files.tags ? !!files.tags.sha && files.tags.sha === this.tagsSha : this.tagsSha === null)
  }

  /** Authenticate a complete snapshot before replacing any part of the active view. */
  async loadFiles(files: VaultFiles, progress?: LoadProgress, preserveChanges = false): Promise<number> {
    const months = Object.keys(files.months).sort().reverse()
    let done = 0
    const shards = await mapMonths(months, async month => {
      const file = files.months[month]!
      const confirmed = preserveChanges && file.sha && this.shardRevisions.get(month)
      if (confirmed && confirmed.sha === file.sha) {
        progress?.(++done, months.length, 0)
        return { month, revision: confirmed }
      }
      const revision = await openMonth(this.key, month, file, confirmed || undefined)
      progress?.(++done, months.length, 0)
      return { month, revision }
    })

    const keepTasks = preserveChanges && (files.todo ? !!files.todo.sha && files.todo.sha === this.todoSha : this.todoSha === null)
    const tasks = keepTasks ? undefined : files.todo
      ? parseTodoPlain(await openSealed(this.key, parseTodoDocument(files.todo.text)))
      : []
    const keepTags = preserveChanges && (files.tags ? !!files.tags.sha && files.tags.sha === this.tagsSha : this.tagsSha === null)
    let tags: string[] = []
    if (!keepTags && files.tags) {
      const doc = JSON.parse(files.tags.text)
      if (doc?.v !== 1 || !isSealed(doc)) throw new VaultHeaderError('tags.json 结构无法识别。')
      const list: unknown = JSON.parse(await openSealed(this.key, doc))
      if (Array.isArray(list)) tags = list.filter((item): item is string => typeof item === 'string')
    }

    const memos = new Map<string, Memo>()
    for (const shard of shards) {
      for (const memo of shard.revision.memos) memos.set(memo.id, memo)
    }
    const pending = preserveChanges ? this.pendingChanges() : null
    this.originals.clear()
    this.memos = memos
    this.sortedMemos = undefined
    this.shardRevisions.clear()
    for (const shard of shards) this.shardRevisions.set(shard.month, shard.revision)
    if (tasks) {
      this.todoItems = reopenAncestors(tasks.filter(todo => !todo.removed))
      this.removedTodos = tasks.filter(todo => todo.removed)
      this.todoHistory = []
      this.todoSha = files.todo?.sha ?? null
      this.todosDirty = false
      this.baseTodos = [...this.todoItems, ...this.removedTodos]
    } else if (pending) delete pending.todos
    if (!keepTags) {
      this.manualTags = tags
      this.tagsSha = files.tags?.sha ?? null
      this.tagsDirty = false
      this.baseTags = [...tags]
    } else if (pending) delete pending.tags
    this.dirty.clear()
    if (pending) this.applyChanges(pending)
    let count = 0
    for (const memo of memos.values()) if (memo.deletedAt === undefined) count++
    return count
  }

  /**
   * All memos, newest first, with pinned notes hoisted to the top.
   * @returns a fresh sorted array.
   */
  all(): Memo[] {
    // Checklist and vocabulary edits should not sort the entire feed. Keep
    // returning a fresh array so callers can re-order it without affecting us.
    this.sortedMemos ??= [...this.memos.values()].filter(m => m.deletedAt === undefined).sort((a, b) => {
      if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1
      return a.createdAt < b.createdAt ? 1 : -1
    })
    return this.sortedMemos.slice()
  }

  /**
   * The whole checklist, in stored order.
   *
   * Display grouping (open first, done sunk to the bottom) is a view concern —
   * {@link splitTodos} does that — so the vault hands back exactly what it
   * stores.
   * @returns a fresh array.
   */
  todos(): Todo[] {
    return [...this.todoItems]
  }

  /** @returns the tags created by hand that currently have no memo using them. */
  addedTags(): string[] {
    return [...this.manualTags]
  }

  /**
   * Add a tag to the vocabulary from the tag manager.
   *
   * The name goes through the same syntax the inline tokenizer accepts, so a
   * hand-added tag is indistinguishable from one written in a memo. Adding a
   * tag that already exists on a memo (or was added before) is a no-op that
   * reports the existing spelling rather than failing.
   * @param raw - the typed name; a leading `#` and surrounding space are fine.
   * @returns the stored spelling and whether anything was added.
   * @throws {Error} with a user-facing reason when the name cannot be a tag.
   */
  addTag(raw: string): TagAddResult {
    const tag = normaliseTagName(raw)
    const problem = tagNameProblem(tag)
    if (problem !== null) throw new Error(problem)
    const key = tagKey(tag)
    for (const memo of this.memos.values()) {
      if (memo.deletedAt !== undefined) continue
      const existing = memo.tags.find((name) => tagKey(name) === key)
      if (existing !== undefined) return { tag: existing, added: false }
    }
    const existing = this.manualTags.find((name) => tagKey(name) === key)
    if (existing !== undefined) return { tag: existing, added: false }
    this.manualTags.push(tag)
    this.tagsDirty = true
    return { tag, added: true }
  }

  /**
   * Delete a tag everywhere: strip it from every memo that carries it, then
   * drop it from the hand-added vocabulary.
   *
   * Only real tag tokens are removed — fenced code, inline code and URLs that
   * happen to contain `#name` are untouched. `updatedAt` deliberately does not
   * move: deleting a tag is housekeeping like re-encoding media, not an edit to
   * the note's own text. The change lands with the normal autosave.
   * @param raw - the tag to delete (case-insensitive).
   * @returns the spelling used, how many memos changed, and whether it had been
   * listed by hand without any memo carrying it.
   */
  removeTag(raw: string): TagRemoveResult {
    const wanted = normaliseTagName(raw)
    const key = tagKey(wanted)
    let display = wanted
    let memos = 0
    let found = false
    for (const [id, memo] of this.memos) {
      if (memo.deletedAt !== undefined) continue
      const original = memo.tags.find((name) => tagKey(name) === key)
      if (original === undefined) continue
      if (!found) {
        display = original
        found = true
      }
      const content = deleteTag(memo.content, original)
      if (content === memo.content) continue
      this.changeMemo(id, { ...memo, content, tags: parseTags(content) })
      memos += 1
    }
    const listed = this.manualTags.find((name) => tagKey(name) === key)
    if (listed !== undefined) {
      if (!found) display = listed
      this.manualTags = this.manualTags.filter((name) => tagKey(name) !== key)
      this.tagsDirty = true
    }
    return { tag: display, memos, listed: listed !== undefined }
  }

  /**
   * Mints a memo id. Kept as a method so tests can stub it.
   * @returns a v4 UUID.
   */
  private newId(): string {
    return crypto.randomUUID()
  }

  /**
   * Record a new memo.
   * @param content - the raw body, tags included.
   * @param images - media refs from {@link FlomoVault.addImage}, in order.
   * @returns the stored memo.
   */
  add(content: string, images?: string[], editorMode?: Memo['editorMode']): Memo {
    const now = new Date().toISOString()
    const memo: Memo = {
      id: this.newId(),
      content,
      ...(editorMode ? { editorMode } : {}),
      createdAt: now,
      updatedAt: now,
      tags: parseTags(content),
      ...(images !== undefined && images.length > 0 ? { images } : {}),
    }
    this.changeMemo(memo.id, memo)
    return memo
  }

  /**
   * Encrypt an image and file it under `media/YYYY-MM-DD/`.
   *
   * The bytes never touch the repository in the clear — media sits in the same
   * private repository as the shards, so it gets the same AES-GCM treatment.
   * The name is random: the path carries the date, the name carries nothing.
   * @param bytes - the image bytes (already downscaled by the caller).
   * @param mime - the image's MIME type, stored beside the ciphertext.
   * @param day - the `YYYY-MM-DD` directory to file it under; defaults to today.
   * @returns the media ref to attach to a memo.
   * @throws when the backing store cannot hold blobs.
   */
  async addImage(bytes: Uint8Array, mime: string, day?: string): Promise<string> {
    const { ref, payload } = await this.prepareAttachment(bytes, mime, day)
    return this.uploadAttachment(ref, payload)
  }

  /** Assign the final name before going online so saved Markdown and local
   * drafts can share the same reference during a retry or after a restart. */
  async prepareAttachment(bytes: Uint8Array, mime: string, day?: string) {
    const sealed = await sealBytes(this.key, bytes)
    const name = Array.from(randomBytes(12), byte => byte.toString(16).padStart(2, '0')).join('') + '.jpg'
    const dayKey = day ?? dayOf(new Date().toISOString())
    const payload = new TextEncoder().encode(
      JSON.stringify({ v: 1, mime, iv: sealed.iv, ct: sealed.ct }),
    )
    const ref = (this.externalMedia ? EXTERNAL_MEDIA_PREFIX : '') + dayKey + '/' + name
    return { ref, payload }
  }

  async uploadAttachment(ref: string, payload: Uint8Array): Promise<string> {
    const external = isExternalMediaRef(ref)
    const path = external ? ref.slice(EXTERNAL_MEDIA_PREFIX.length) : ref
    if (!/^\d{4}-\d{2}-\d{2}\/[\w-]+\.jpg$/.test(path)) throw new VaultHeaderError('图片引用不合法。')
    if (external) {
      if (!this.externalMedia) throw new VaultHeaderError('上传这张图片需要原来的对象存储配置。')
      return this.externalMedia.put(path.slice(0, 10), path.slice(11), payload)
    }
    if (this.store.writeBlob === undefined) {
      throw new Error('当前存储不支持图片。')
    }
    try {
      await this.store.writeBlob(`${MEDIA_DIR}/${path}`, payload, { message: `flomo: media ${path}` })
    } catch (error) {
      // The earlier PUT may have reached GitHub even if its response was lost.
      if (!(error instanceof GitHubConflictError) || !this.store.readBlob) throw error
      const found = await this.store.readBlob(`${MEDIA_DIR}/${path}`)
      if (!found || found.bytes.length !== payload.length ||
          !found.bytes.every((v, i) => v === payload[i])) throw error
    }
    return ref
  }

  /**
   * Re-encode one existing image in place, keeping its ref.
   *
   * Used by the "recompress old images" pass after the encoder switched to
   * WebP: the memo keeps pointing at the same name, only the sealed bytes under
   * it change. The caller decides whether the new bytes are worth keeping.
   * @param ref - the existing media ref (repository or bucket).
   * @param bytes - the new, already-encoded image bytes.
   * @param mime - the new image's MIME type.
   * @throws when the image is not where the ref says it is.
   */
  async replaceImage(ref: string, bytes: Uint8Array, mime: string): Promise<void> {
    const sealed = await sealBytes(this.key, bytes)
    const payload = new TextEncoder().encode(
      JSON.stringify({ v: 1, mime, iv: sealed.iv, ct: sealed.ct }),
    )
    const name = ref.slice(ref.lastIndexOf('/') + 1)
    if (isExternalMediaRef(ref)) {
      if (this.externalMedia === null) {
        throw new VaultHeaderError('这张图片存在对象存储里，但本设备还没配置。')
      }
      const day = ref.slice(EXTERNAL_MEDIA_PREFIX.length, ref.lastIndexOf('/'))
      await this.externalMedia.put(day, name, payload)
      return
    }
    if (this.store.writeBlob === undefined || this.store.readBlob === undefined) {
      throw new Error('当前存储不支持图片。')
    }
    if (!/^[\d-]+\/[\w.-]+$/.test(ref) || ref.includes('..')) {
      throw new VaultHeaderError(`图片引用不合法：${ref}`)
    }
    const existing = await this.store.readBlob(`${MEDIA_DIR}/${ref}`)
    if (existing === null) throw new VaultHeaderError('图片不存在，可能已被删除。')
    await this.store.writeBlob(`${MEDIA_DIR}/${ref}`, payload, {
      sha: existing.sha,
      message: `flomo: recompress ${ref}`,
    })
  }

  /**
   * Fetch and decrypt one attached image.
   * @param ref - the media ref a memo carries.
   * @returns the image bytes and their MIME type.
   * @throws {VaultHeaderError} when the blob is missing or malformed.
   * @throws {DecryptError} when the ciphertext does not authenticate.
   */
  async readImage(ref: string): Promise<{ bytes: Uint8Array; mime: string }> {
    const { bytes } = await this.readStoredPayload(ref)
    return this.openImagePayload(bytes)
  }

  /** Authenticate an encrypted image from the local cache or its backing store. */
  async openImagePayload(payload: Uint8Array) {
    let parsed: { v?: number; mime?: string; iv?: string; ct?: string }
    try {
      parsed = JSON.parse(new TextDecoder().decode(payload)) as typeof parsed
    } catch {
      throw new VaultHeaderError('图片数据无法识别。')
    }
    // `v` is a version marker, not part of the seal: a payload that only carries
    // iv/ct is still openable, and rejecting it would strand otherwise fine
    // media. Anything else gets named by its fields, because "structure" alone
    // gives nobody anything to act on.
    if (
      typeof parsed.iv !== 'string' ||
      typeof parsed.ct !== 'string' ||
      (parsed.v !== undefined && parsed.v !== 1)
    ) {
      const keys = Object.keys(parsed as Record<string, unknown>).slice(0, 8).join('、')
      throw new VaultHeaderError(
        `图片数据结构无法识别（字段：${keys === '' ? '空对象' : keys}）。`,
      )
    }
    const bytes = await openBytes(this.key, { iv: parsed.iv, ct: parsed.ct })
    return { bytes, mime: typeof parsed.mime === 'string' ? parsed.mime : 'image/jpeg' }
  }

  /** Build an independent repository snapshot without saving to the live store.
   * Reuse the normal shard writer and validate each attachment before including it. */
  async backup({ write, progress, signal }: ArchiveWriter, localImage?: (ref: string) => Promise<Uint8Array | undefined>) {
    const encode = (text: string) => new TextEncoder().encode(text)
    const copy = new FlomoVault({
      readText: async () => null, listDir: async () => [],
      async writeText(path, text) { signal.throwIfAborted(); write(path, encode(text)); return '' },
    }, this.header, this.key, this.rawKey)
    const notes = [...this.all(), ...this.trashed()]
    const paths = new Map<string, string>()
    for (const memo of notes) mapMemoImages(memo, ref => {
      if (storedImage(ref)) paths.set(ref, ref)
      return ref
    })
    // A bucket object and a repository file can share the same basename.
    const used = new Set(paths.keys())
    for (const ref of paths.keys()) {
      if (!isExternalMediaRef(ref)) continue
      const to = archivedMediaName(ref, used)
      paths.set(ref, to)
      used.add(to)
    }
    copy.merge(notes.map(m => mapMemoImages(m, ref => paths.get(ref) ?? ref)))
    copy.todoItems = this.todoItems.slice()
    copy.removedTodos = this.removedTodos.slice()
    copy.todosDirty = true
    copy.manualTags = this.manualTags.slice()
    copy.tagsDirty = true
    signal.throwIfAborted()
    write(HEADER_FILE, encode(JSON.stringify(this.header) + '\n'))
    await copy.flush()
    let done = 0
    progress(0, paths.size)
    for (const [ref, to] of paths) {
      signal.throwIfAborted()
      const bytes = await localImage?.(ref) ?? (await this.readStoredPayload(ref)).bytes
      await this.openImagePayload(bytes)
      signal.throwIfAborted()
      write(MEDIA_DIR + '/' + to, bytes)
      progress(++done, paths.size)
    }
  }

  /**
   * Every media ref the notebook mentions, repository and bucket alike.
   *
   * Covers both places a ref can live: inline `![图片](ref)` in the body, and the
   * older `images[]` list the attachment tiles read. Migration needs the union,
   * or a pre-inline image would be left behind in the repository.
   * @returns the unique refs, in first-seen order.
   */
  imageRefs(): string[] {
    const seen = new Set<string>()
    for (const memo of this.memos.values()) {
      for (const ref of memo.images ?? []) seen.add(ref)
      for (const match of memo.content.matchAll(/!\[[^\]\n]*\]\(([^)\s]+)\)/g)) {
        const ref = match[1]
        if (ref !== undefined) seen.add(ref)
      }
    }
    return [...seen]
  }

  /**
   * Read the sealed payload of any image, no matter where it is stored.
   *
   * Stats need both numbers: the bytes on disk (what the repository or bucket
   * charges for) and, via {@link readImage}, the decrypted bytes. Keeping this
   * separate from {@link readSealedMedia} lets the repository-only migration
   * stay strict about refs it is allowed to touch.
   * @param ref - the media ref a memo carries.
   * @returns the payload exactly as stored (JSON envelope), with its sha when
   * the repository provided one.
   * @throws {VaultHeaderError} when the ref is invalid or the blob is absent.
   */
  async readStoredPayload(ref: string): Promise<{ bytes: Uint8Array; sha?: string }> {
    if (isExternalMediaRef(ref)) {
      if (this.externalMedia === null) {
        throw new VaultHeaderError('这张图片存在对象存储里，但本设备还没配置。')
      }
      return { bytes: await this.externalMedia.get(ref) }
    }
    return await this.readSealedMedia(ref)
  }

  /**
   * Read one sealed image out of the repository, without decrypting it.
   *
   * Migration moves ciphertext verbatim: the bytes are already sealed under the
   * vault key, so decrypting and re-sealing would only risk a rewrite.
   * @param ref - a repository media ref (`YYYY-MM-DD/name.ext`).
   * @returns the sealed payload and its blob sha.
   * @throws {VaultHeaderError} when the ref is not a repository ref or is absent.
   */
  async readSealedMedia(ref: string): Promise<{ bytes: Uint8Array; sha: string }> {
    if (isExternalMediaRef(ref)) {
      throw new VaultHeaderError('这张图片已经不在仓库里了。')
    }
    if (this.store.readBlob === undefined) throw new Error('当前存储不支持图片。')
    if (!/^[\d-]+\/[\w.-]+$/.test(ref) || ref.includes('..')) {
      throw new VaultHeaderError(`图片引用不合法：${ref}`)
    }
    const file = await this.store.readBlob(`${MEDIA_DIR}/${ref}`)
    if (file === null) throw new VaultHeaderError(`图片不存在：${ref}`)
    return { bytes: file.bytes, sha: file.sha }
  }

  /**
   * Point every mention of a ref at its replacement.
   *
   * Used by migration after the object has been uploaded: the body keeps
   * rendering through the same `![图片](ref)` shape, only the ref now starts with
   * `r2/`. `updatedAt` deliberately does not move — moving a picture is not an
   * edit the reader made, and bumping it would reshuffle the review views.
   * @param replacements - old ref to new ref.
   * @returns how many memos changed.
   */
  rewriteMediaRefs(replacements: ReadonlyMap<string, string>): number {
    if (replacements.size === 0) return 0
    let changed = 0
    for (const [id, memo] of this.memos) {
      let content = memo.content
      for (const [from, to] of replacements) {
        if (content.includes(from)) content = content.split(from).join(to)
      }
      const images = memo.images?.map((ref) => replacements.get(ref) ?? ref)
      const imagesChanged =
        images !== undefined &&
        memo.images !== undefined &&
        images.some((ref, index) => ref !== memo.images?.[index])
      if (content === memo.content && !imagesChanged) continue
      const updated: Memo = {
        ...memo,
        content,
        tags: parseTags(content),
        ...(images === undefined ? {} : { images }),
      }
      this.changeMemo(id, updated)
      changed += 1
    }
    return changed
  }

  /**
   * Remove one sealed image from the repository, after it has been copied out.
   *
   * Best effort by contract: a blob that cannot be deleted leaves the repository
   * slightly larger, which is not worth failing a completed migration over.
   * @param ref - the repository ref that was migrated.
   * @param sha - the blob sha the delete must match.
   * @returns true when the object is gone.
   */
  async dropRepositoryMedia(ref: string, sha: string): Promise<boolean> {
    if (this.store.deleteText === undefined) return false
    try {
      await this.store.deleteText(`${MEDIA_DIR}/${ref}`, {
        sha,
        message: `flomo: move ${ref} to object storage`,
      })
      return true
    } catch {
      return false
    }
  }

  /**
   * Replace a memo's body, re-parsing its tags.
   * @param id - the memo to edit.
   * @param content - the new body.
   * @returns the updated memo.
   * @throws when the id is unknown.
   */
  edit(id: string, content: string, legacyMode?: Memo['editorMode']): Memo {
    const existing = this.memos.get(id)
    if (!existing || existing.deletedAt !== undefined) throw new Error(`找不到 memo：${id}`)
    const updated: Memo = {
      ...existing,
      ...(!existing.editorMode && legacyMode ? { editorMode: legacyMode } : {}),
      content,
      tags: parseTags(content),
      updatedAt: new Date().toISOString(),
    }
    this.changeMemo(id, updated)
    this.syncFromDiary(updated, existing)
    return updated
  }

  /** Resolve precisely the versions reviewed. Undefined content keeps both.
   * Leave merged copies in the recycle bin so this operation is recoverable. */
  resolveConflict(copy: Memo, original?: Memo, content?: string): void {
    if (!copy.conflictOf || copy.deletedAt !== undefined || !equal(copy, this.memos.get(copy.id))) {
      throw Error('副本已发生变化，请重新打开对比。')
    }
    const { conflictOf, ...independent } = copy
    if (content === undefined) {
      this.changeMemo(copy.id, independent)
      return
    }
    if (!original || original.id !== conflictOf || original.id === copy.id || original.deletedAt !== undefined ||
        !equal(original, this.memos.get(original.id))) throw Error('原笔记已发生变化，请重新打开对比。')
    if (!content.trim()) throw Error('请填写合并后的正文。')
    const images = [...new Set([...(original.images ?? []), ...(copy.images ?? [])])]
    const updated = this.edit(original.id, content)
    if (images.length) this.changeMemo(original.id, { ...updated, images })
    this.changeMemo(copy.id, { ...independent, deletedAt: Date.now() })
  }

  /**
   * Toggle or set a memo's pinned flag.
   * @param id - the memo to change.
   * @param pinned - the new value; omitted toggles.
   * @returns the updated memo.
   */
  pin(id: string, pinned?: boolean): Memo {
    const existing = this.memos.get(id)
    if (!existing || existing.deletedAt !== undefined) throw new Error(`找不到 memo：${id}`)
    const updated: Memo = { ...existing, pinned: pinned ?? !existing.pinned }
    if (!updated.pinned) delete updated.pinned
    this.changeMemo(id, updated)
    return updated
  }

  /** Keep the record and its media references in the same encrypted shard.
   * Moving in or out is a single write, even on a flaky connection. */
  trash(id: string, now = Date.now()): boolean {
    const memo = this.memos.get(id)
    if (!memo || memo.deletedAt !== undefined) return false
    this.changeMemo(id, { ...memo, deletedAt: now })
    return true
  }

  trashed(now = Date.now()) {
    return [...this.memos.values()].filter((memo): memo is Memo & { deletedAt: number } =>
      memo.deletedAt !== undefined && memo.deletedAt > now - TRASH_TTL
    ).sort((a, b) => b.deletedAt - a.deletedAt)
  }

  restore(id: string, now = Date.now()): boolean {
    const memo = this.memos.get(id)
    if (!memo || memo.deletedAt === undefined || memo.deletedAt <= now - TRASH_TTL) return false
    const { deletedAt, ...active } = memo
    this.changeMemo(id, active)
    return true
  }

  /** Never purge a live note, including from a stale dialog. */
  purge(id: string): boolean {
    return this.memos.get(id)?.deletedAt !== undefined && this.remove(id)
  }

  /**
   * Delete a memo.
   * @param id - the memo to remove.
   * @returns true when something was removed.
   */
  remove(id: string): boolean {
    const existing = this.memos.get(id)
    if (!existing) return false
    this.changeMemo(id, null)
    return true
  }

  /**
   * Mark the checklist as needing a write. Todo changes share the memo writes'
   * debounce-and-flush pipeline, only ever landing in their own file.
   */
  private touchTodos(): void {
    const beforeRepair = this.todoItems
    this.todoItems = reopenAncestors(beforeRepair)
    this.todosDirty = true
    if (this.todoItems !== beforeRepair) this.syncChecks(beforeRepair)
  }

  todoTrash(): Todo[] { return this.removedTodos.slice() }
  get canUndoTodos(): boolean { return this.todoHistory.length > 0 }

  /** The tree operations are immutable. A multi-row action needs one pair of
   * references, never a plaintext history file or a snapshot of the diary. */
  changeTodos<T>(run: () => T): T {
    if (this.checkBatch) return run()
    const prior = { active: this.todoItems, removed: this.removedTodos }
    const batch: { before?: Todo[] } = {}
    this.checkBatch = batch
    try {
      return run()
    } finally {
      this.checkBatch = undefined
      if (batch.before) this.syncChecks(batch.before)
      if (prior.active !== this.todoItems || prior.removed !== this.removedTodos) {
        this.todoHistory.push(prior)
        if (this.todoHistory.length > 30) this.todoHistory.shift()
      }
    }
  }

  undoTodos(): void {
    const prior = this.todoHistory.pop()
    if (!prior) return
    const before = this.todoItems
    this.todoItems = prior.active
    this.removedTodos = prior.removed
    this.syncChecks(before)
    this.touchTodos()
  }

  /** The host can veto a write when another editor has a pending draft. */
  canWriteTodoSource?: (day: string, memo: Memo) => boolean

  private syncChecks(before: Todo[]): void {
    // A parent toggle can touch many children. Compare the final tree once,
    // including when several independent toggles share a single undo step.
    if (this.checkBatch) {
      this.checkBatch.before ??= before
      return
    }
    const old = new Map(flattenTodos(before).map(({ todo }) => [todo.id, !!todo.completedAt]))
    const diaries = new Map<Memo, Map<string, Todo[]>>()
    for (const { todo } of flattenTodos(this.todoItems)) {
      const ref = todo.source
      if (!ref || !old.has(todo.id) || old.get(todo.id) === !!todo.completedAt) continue
      const memo = this.memos.get(ref.memoId)
      if (!memo || memo.deletedAt !== undefined || !memo.tags.includes('日记/' + ref.day.replaceAll('-', '/'))) continue
      const days = diaries.get(memo) ?? new Map<string, Todo[]>()
      diaries.set(memo, days)
      const items = days.get(ref.day) ?? []
      days.set(ref.day, items)
      items.push(todo)
    }
    for (const [memo, days] of diaries) {
      const lines = memo.content.split('\n')
      let changed = false
      for (const [day, items] of days) {
        const rows = todoLinks(memo.id, day, memo.content)
        // Retain every candidate for a token. sourceRow still rejects
        // ambiguous links and checks the original image references.
        const byToken = new Map<string, typeof rows>()
        for (const row of rows) {
          const matches = byToken.get(row.source.token) ?? []
          matches.push(row)
          byToken.set(row.source.token, matches)
        }
        let checked = false
        for (const todo of items) {
          const ref = todo.source!
          const row = sourceRow(byToken.get(ref.token) ?? [], ref)
          if (!row || row.done === !!todo.completedAt) continue
          const line = lines[row.line]
          if (!line?.startsWith(row.prefix)) continue
          if (!checked && this.canWriteTodoSource?.(day, memo) === false) break
          checked = true
          changed = true
          lines[row.line] = row.prefix.replace(/\[[ xX]\]/, todo.completedAt ? '[x]' : '[ ]') + line.slice(row.prefix.length)
        }
      }
      if (changed) this.changeMemo(memo.id, { ...memo, content: lines.join('\n'), updatedAt: new Date().toISOString() })
    }
  }

  private syncFromDiary(memo: Memo, previous: Memo): void {
    const linked = flattenTodos(this.todoItems).filter(({ todo }) => todo.source?.memoId === memo.id)
    if (!linked.length) return
    const days = new Set(linked.map(({ todo }) => todo.source!.day))
    for (const day of days) {
      if (!memo.tags.includes('日记/' + day.replaceAll('-', '/'))) continue
      const rows = todoLinks(memo.id, day, memo.content)
      const before = todoLinks(memo.id, day, previous.content)
      for (const { todo } of linked) {
        const row = sourceRow(rows, todo.source!)
        if (!row || row.done === sourceRow(before, todo.source!)?.done) continue
        // A subsequent diary edit must never be undone by an older TODO action.
        this.todoHistory = []
        this.toggleTodo(todo.id, row.done)
      }
    }
  }

  /** Import explicit diary selections, ignoring an existing link or an ambiguous row. */
  linkTodos(memoId: string, day: string, selected: number[]): number {
    const memo = this.memos.get(memoId)
    if (!memo || memo.deletedAt !== undefined || !memo.tags.includes('日记/' + day.replaceAll('-', '/'))) return 0
    const rows = todoLinks(memoId, day, memo.content)
    const existing = flattenTodos([...this.todoItems, ...this.removedTodos])
    let added = 0
    for (const row of rows.slice().reverse()) {
      if (!selected.includes(row.source.at) || !sourceRow(rows, row.source)) continue
      if (existing.some(({ todo }) => todo.source && sourceRow(rows, todo.source) === row)) continue
      const item = this.addTodo(row.source.text)
      this.updateTodo(item.id, { source: row.source, plan: day })
      if (row.done) this.toggleTodo(item.id, true)
      added++
    }
    return added
  }

  /**
   * Add a task — at the top of the checklist, or as the newest child of
   * another task when a parent is given.
   * @param content - the task title.
   * @param parentId - the parent task's id, or null for the top level.
   * @returns the stored todo.
   * @throws when the parent id is unknown.
   */
  addTodo(content: string, parentId: string | null = null): Todo {
    const now = new Date().toISOString()
    const todo: Todo = { id: this.newId(), content, createdAt: now }
    this.todoItems = insertTodoAt(this.todoItems, todo, parentId)
    this.touchTodos()
    return todo
  }

  /**
   * Rewrite a task's detail fields — title, markdown description, priority and
   * due date. Clearing a field takes `null` in the patch.
   * @param id - the todo to edit, anywhere in the tree.
   * @param patch - the fields to change; omitted fields stay as they are.
   * @returns the updated todo.
   * @throws when the id is unknown.
   */
  updateTodo(id: string, patch: TodoPatch): Todo {
    const existing = findTodo(this.todoItems, id)
    if (existing === null) throw new Error(`找不到 todo：${id}`)
    const updated: Todo = { ...existing }
    if (patch.content !== undefined && patch.content.trim() !== '') updated.content = patch.content
    if (patch.notes !== undefined) {
      if (patch.notes === null || patch.notes.trim() === '') delete updated.notes
      else updated.notes = patch.notes
    }
    if (patch.priority !== undefined) {
      if (patch.priority === null) delete updated.priority
      else updated.priority = patch.priority
    }
    if (patch.due !== undefined) {
      if (patch.due === null || patch.due === '') delete updated.due
      else updated.due = patch.due
    }
    for (const key of ['plan', 'time', 'remind', 'repeat', 'project', 'tags', 'source'] as const) {
      const value = patch[key]
      if (value === undefined) continue
      if (!value || (Array.isArray(value) && !value.length)) delete updated[key]
      else Object.assign(updated, { [key]: value })
    }
    if (!updated.time || !(updated.plan || updated.due)) delete updated.remind
    if ((patch.plan !== undefined || (!updated.plan && patch.due !== undefined)) && updated.repeat?.anchor) {
      updated.repeat = { ...updated.repeat }
      delete updated.repeat.anchor
    }
    this.todoItems = updateTodoAt(this.todoItems, id, () => updated)
    this.touchTodos()
    return updated
  }

  /**
   * Replace a task's text — the one-field shape of {@linkcode updateTodo}.
   * @param id - the todo to edit.
   * @param content - the new text.
   * @returns the updated todo.
   * @throws when the id is unknown.
   */
  editTodo(id: string, content: string): Todo {
    return this.updateTodo(id, { content })
  }

  /**
   * Demote a task under the sibling above it, subtree riding along.
   * @param id - the task to demote.
   * @returns the updated task.
   * @throws when the id is unknown.
   */
  indentTodo(id: string): Todo {
    const existing = findTodo(this.todoItems, id)
    if (existing === null) throw new Error(`找不到 todo：${id}`)
    this.todoItems = indentTodoAt(this.todoItems, id)
    this.touchTodos()
    return findTodo(this.todoItems, id) ?? existing
  }

  /**
   * Promote a task to its parent's level, right after the parent.
   * @param id - the task to promote.
   * @returns the updated task.
   * @throws when the id is unknown.
   */
  outdentTodo(id: string): Todo {
    const existing = findTodo(this.todoItems, id)
    if (existing === null) throw new Error(`找不到 todo：${id}`)
    this.todoItems = outdentTodoAt(this.todoItems, id)
    this.touchTodos()
    return findTodo(this.todoItems, id) ?? existing
  }

  /**
   * Swap a task with the sibling above or below it.
   * @param id - the task to move.
   * @param dir - −1 up, +1 down.
   * @returns the updated task.
   * @throws when the id is unknown.
   */
  moveTodo(id: string, dir: -1 | 1): Todo {
    const existing = findTodo(this.todoItems, id)
    if (existing === null) throw new Error(`找不到 todo：${id}`)
    this.todoItems = moveTodoAt(this.todoItems, id, dir)
    this.touchTodos()
    return findTodo(this.todoItems, id) ?? existing
  }

  /**
   * Move a task — subtree riding along — to become the last child of another
   * task, the landing a drag-onto drop wants. Dropping onto itself or one of
   * its own descendants is refused and the checklist stays as it was; a null
   * parent lifts the task back to the top level.
   * @param id - the todo to move.
   * @param parentId - the parent task's id, or null for the top level.
   * @returns the moved todo.
   * @throws when the id is unknown.
   */
  moveTodoUnder(id: string, parentId: string | null): Todo {
    const existing = findTodo(this.todoItems, id)
    if (existing === null) throw new Error(`找不到 todo：${id}`)
    this.todoItems = reparentTodoAt(this.todoItems, id, parentId)
    this.touchTodos()
    return findTodo(this.todoItems, id) ?? existing
  }

  /**
   * Reorder a task to sit directly before or after another task, at that
   * task's own level — the landing a drag-on-a-row-edge drop wants. The
   * subtree rides along; a target inside the dragged subtree is refused and
   * the checklist stays as it was.
   * @param id - the todo to move.
   * @param targetId - the reference task to land beside.
   * @param side - land before or after the reference task.
   * @returns the moved todo.
   * @throws when the id is unknown.
   */
  moveTodoBeside(id: string, targetId: string, side: 'before' | 'after'): Todo {
    const existing = findTodo(this.todoItems, id)
    if (existing === null) throw new Error(`找不到 todo：${id}`)
    this.todoItems = reorderTodoAt(this.todoItems, id, targetId, side)
    this.touchTodos()
    return findTodo(this.todoItems, id) ?? existing
  }

  /**
   * Completing a parent checks its open descendants. Reopening preserves
   * independently completed work, and makes all ancestors reachable again.
   * @param id - the todo to change.
   * @param done - the new value; omitted toggles.
   * @returns the updated todo.
   * @throws when the id is unknown.
   */
  toggleTodo(id: string, done?: boolean): Todo {
    const todo = findTodo(this.todoItems, id)
    if (todo === null) throw new Error(`找不到 todo：${id}`)
    const next = done ?? todo.completedAt === undefined
    if (next === (todo.completedAt !== undefined)) return todo
    const before = this.todoItems
    const stamp = new Date().toISOString()
    const updated = setTodoDone(todo, next, stamp)
    this.todoItems = reopenAncestors(updateTodoAt(before, id, () => updated))
    if (next) {
      const previouslyDone = new Set(flattenTodos([todo]).filter((e) => e.todo.completedAt).map((e) => e.todo.id))
      for (const entry of flattenTodos([updated])) {
        const task = entry.todo
        if (!task.repeat || task.nextId || previouslyDone.has(task.id)) continue
        // A repeating parent carries its subtree as a unit. Its children must
        // not also create independent copies on the same completion.
        if (entry.parents.some((p) => p.repeat)) continue
        const copy = this.freshTask(task, stamp)
        Object.assign(copy, occurrenceDate(task, dayOf(new Date(stamp))))
        const parent = flattenTodos(before).find((e) => e.todo.id === task.id)?.parents.at(-1)
        this.todoItems = updateTodoAt(this.todoItems, task.id, (t) => ({ ...t, nextId: copy.id }))
        this.todoItems = insertTodoAt(this.todoItems, copy, parent && !findTodo(this.todoItems, parent.id)?.completedAt ? parent.id : null)
      }
    }
    this.syncChecks(before)
    this.touchTodos()
    return findTodo(this.todoItems, id)!
  }

  private freshTask(todo: Todo, stamp: string): Todo {
    const copy = { ...todo, id: this.newId(), createdAt: stamp }
    delete copy.source
    delete copy.checkedBy
    delete copy.completedAt
    delete copy.nextId
    delete copy.removed
    if (todo.children) copy.children = todo.children.map((child) => this.freshTask(child, stamp))
    return copy
  }

  duplicateTodo(id: string): void {
    const task = findTodo(this.todoItems, id)
    if (!task) return
    const copy = this.freshTask(task, new Date().toISOString())
    copy.content += '（副本）'
    this.todoItems = insertAfterTodoAt(this.todoItems, id, copy)
    this.touchTodos()
  }

  removeTodo(id: string): boolean {
    const entry = flattenTodos(this.todoItems).find((e) => e.todo.id === id)
    if (!entry) return false
    const parent = entry.parents.at(-1)
    const index = (parent?.children ?? this.todoItems).indexOf(entry.todo)
    const removed = { at: new Date().toISOString(), parent: parent?.id ?? null, index }
    this.removedTodos = [{ ...entry.todo, removed }, ...this.removedTodos]
    this.todoItems = removeTodoAt(this.todoItems, id)[0]
    if (parent?.children?.length === 1) {
      this.todoItems = updateTodoAt(this.todoItems, parent.id, (task) => {
        const leaf = { ...task }
        delete leaf.children
        return leaf
      })
    }
    this.touchTodos()
    return true
  }

  restoreTodo(id: string): void {
    const task = this.removedTodos.find((item) => item.id === id)
    if (!task?.removed || findTodo(this.todoItems, id)) return
    const { removed, ...restored } = task
    const parent = removed.parent && findTodo(this.todoItems, removed.parent)
    const insert = (rows: Todo[]) => {
      const copy = rows.slice()
      copy.splice(removed.index, 0, restored)
      return copy
    }
    this.todoItems = parent
      ? updateTodoAt(this.todoItems, parent.id, (item) => ({ ...item, children: insert(item.children ?? []) }))
      : insert(this.todoItems)
    this.removedTodos = this.removedTodos.filter((item) => item.id !== id)
    this.touchTodos()
  }

  purgeTodo(id: string): void {
    this.removedTodos = this.removedTodos.filter((item) => item.id !== id)
    this.todoHistory = []
    this.touchTodos()
  }

  clearCompletedTodos(): number {
    const { active, removed } = collectCompleted(this.todoItems, new Date().toISOString())
    if (removed.length) {
      this.todoItems = active
      this.removedTodos = [...removed, ...this.removedTodos]
      this.touchTodos()
    }
    return flattenTodos(removed).length
  }

  /** @returns the shard months with unsaved changes. */
  get dirtyMonths(): string[] {
    return [...this.dirty.keys()].sort()
  }

  /**
   * Whether any change — memo or todo — is waiting to be written.
   *
   * The single question a session's save path needs; the memo-only
   * {@link FlomoVault.dirtyMonths} stays for callers that specifically care
   * about shards.
   */
  get hasPendingWrites(): boolean {
    return this.dirty.size > 0 || this.todosDirty || this.tagsDirty
  }

  /**
   * Merge imported memos into the vault.
   *
   * Additive and non-destructive by design: an id that already exists is left
   * alone rather than overwritten, so importing a backup over a working vault
   * cannot silently roll back newer edits. Tags are re-derived from the body
   * for the same reason {@link parseMemosJson} does not trust them.
   * @param memos - the memos to merge.
   * @returns how many were added and how many were already present.
   */
  merge(memos: readonly Memo[]): { added: number; duplicates: number } {
    let added = 0
    let duplicates = 0

    for (const memo of memos) {
      if (this.memos.has(memo.id)) {
        duplicates += 1
        continue
      }
      const normalised: Memo = { ...memo, tags: parseTags(memo.content) }
      this.changeMemo(normalised.id, normalised)
      added += 1
    }

    return { added, duplicates }
  }

  /**
   * Seal and push every dirty shard.
   *
   * Writes are chained so overlapping calls cannot interleave. The dirty set is
   * snapshotted up front and cleared only after a shard lands, so a failure
   * leaves the unsaved work pending rather than silently dropping it.
   *
   * Every file gets its own turn: a month that will not write — too large, or
   * still contested after {@link FlomoVault.mergeRemoteShard} — no longer holds
   * back the months after it or the checklist. Only a failure that is about the
   * connection rather than the file stops the run early, since everything left
   * would only fail the same way.
   *
   * A write that lost a race with another device is recovered from rather than
   * reported: the remote copy is folded in and the write tried once more. Until
   * this existed a stale sha failed every save, and every retry, until the next
   * unlock.
   *
   * @returns the months that were written.
   */
  async flush(): Promise<string[]> {
    if (!this.hasPendingWrites) return []
    const cutoff = Date.now() - TRASH_TTL
    for (const memo of this.memos.values()) {
      if (memo.deletedAt !== undefined && memo.deletedAt <= cutoff) this.purge(memo.id)
    }

    const run = async (): Promise<string[]> => {
      // Recomputed inside the chained run, so a flush queued behind another
      // one writes only what is still pending rather than re-writing what the
      // previous run already landed.
      const months = this.dirtyMonths
      const written: string[] = []
      let failure: { error: unknown } | undefined
      const attempt = async (write: () => Promise<void>): Promise<void> => {
        if (failure !== undefined && aboutTheConnection(failure.error)) return
        try {
          await write()
        } catch (error) {
          failure ??= { error }
        }
      }

      for (const month of months) {
        await attempt(async () => {
          await this.writeShard(month)
          written.push(month)
        })
      }

      // The checklist lands in its own file — a ticked box never rewrites a
      // month of notes. The write joins the same chained run as the shards, so
      // overlapping flushes still cannot interleave.
      if (this.todosDirty) await attempt(() => this.writeTodos())

      // The hand-added tag vocabulary, same envelope as the checklist.
      if (this.tagsDirty) await attempt(() => this.writeTags())

      if (failure !== undefined) throw failure.error
      return written
    }

    const result = this.writeChain.then(run, run)
    this.writeChain = result.then(
      () => undefined,
      () => undefined,
    )
    return result
  }

  /**
   * Write one month's shard, folding in another device's copy if it landed first.
   *
   * The dirty revision is captured before the upload, so that an edit made
   * while it is in the air still gets a write of its own.
   * @param month - the shard month.
   */
  private async writeShard(month: string): Promise<void> {
    let revision: number | undefined
    let uploaded: Memo[]
    const write = async (): Promise<MonthRevision> => {
      const inMonth = [...this.memos.values()].filter(
        (memo) => monthOf(memo.createdAt) === month,
      )
      inMonth.sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1))
      revision = this.dirty.get(month)
      uploaded = inMonth
      return writeMonth(this.store, this.key, month, inMonth, this.shardRevisions.get(month))
    }
    const path = `${DATA_DIR}/${month}.json`
    let savedRevision: MonthRevision
    try {
      savedRevision = await write()
    } catch (error) {
      if (!(error instanceof GitHubConflictError)) throw error
      // Only a copy that opens is replaced. One that does not may be a damaged
      // upload or not this vault's at all, so the conflict stands.
      this.remoteRevision++
      await this.mergeRemoteShard(month).catch((cause: unknown) => {
        throw new GitHubConflictError(
          `${error.message}远端内容无法读取，未覆盖。`,
          error.status,
          path,
          { cause },
        )
      })
      savedRevision = await write()
    }
    this.shardRevisions.set(month, { ...savedRevision, memos: uploaded! })
    const saved = new Map(uploaded!.map(memo => [memo.id, memo]))
    for (const [id, before] of this.originals) {
      const current = this.memos.get(id)
      const record = before ?? current ?? saved.get(id)
      if (record && monthOf(record.createdAt) !== month) continue
      if (saved.get(id) === current) this.originals.delete(id)
      else this.originals.set(id, saved.get(id) ?? null)
    }
    if (this.dirty.get(month) === revision) this.dirty.delete(month)
  }

  /**
   * Fold the remote copy of a month into this one, and take its sha.
   *
   * Replace the stale month with its authenticated remote copy and replay just
   * the locally changed records. This also respects concurrent purges.
   * @param month - the shard month.
   */
  private async mergeRemoteShard(month: string): Promise<void> {
    const previous = this.shardRevisions.get(month)
    const file = await readMonth(this.store, month, previous)
    if (!file) {
      // Gone from the repository altogether: the retry recreates it.
      this.shardRevisions.delete(month)
      return
    }
    const revision = await openMonth(this.key, month, file, previous)
    const remote = revision.memos
    const pending = this.pendingChanges().memos.filter(({ before, after }) =>
      (before || after) && monthOf((before ?? after)!.createdAt) === month)
    this.sortedMemos = undefined
    for (const [id, memo] of this.memos) {
      if (monthOf(memo.createdAt) === month) this.memos.delete(id)
    }
    for (const { id } of pending) this.originals.delete(id)
    for (const memo of remote) {
      if (monthOf(memo.createdAt) === month) this.memos.set(memo.id, memo)
    }
    this.applyChanges({ memos: pending })
    this.shardRevisions.set(month, revision)
  }

  /**
   * Write the checklist, folding in what another device added if it landed first.
   */
  private async writeTodos(): Promise<void> {
    const write = async (): Promise<void> => {
      const active = this.todoItems
      const removed = this.removedTodos
      const body = await seal(this.key, JSON.stringify([...active, ...removed]))
      const doc: TodoDocument = {
        v: 1,
        iv: body.iv,
        ct: body.ct,
        updatedAt: new Date().toISOString(),
      }
      this.todoSha = await this.store.writeText(TODO_FILE, `${JSON.stringify(doc)}\n`, {
        sha: this.todoSha ?? undefined,
        message: 'flomo: update todo',
      })
      // A tick made while this write was in the air still needs a write of its own.
      this.baseTodos = [...active, ...removed]
      this.todosDirty = active !== this.todoItems || removed !== this.removedTodos
    }
    try {
      await write()
    } catch (error) {
      if (!(error instanceof GitHubConflictError)) throw error
      this.remoteRevision++
      await this.mergeRemoteTodos()
      await write()
    }
  }

  /** Preserve both task trees if two devices edited the same one. */
  private async mergeRemoteTodos(): Promise<void> {
    const file = await this.store.readText(TODO_FILE)
    if (!file) { this.todoSha = null; return }
    const remote = parseTodoPlain(await openSealed(this.key, parseTodoDocument(file.text)))
    this.todoSha = file.sha
    const items = this.mergeTasks(this.baseTodos, [...this.todoItems, ...this.removedTodos], remote)
    this.baseTodos = remote
    this.todoItems = reopenAncestors(items.filter(task => !task.removed))
    this.removedTodos = items.filter(task => task.removed)
  }

  /** Rebase changes to the tag list on a concurrent save. */
  private async writeTags(): Promise<void> {
    const write = async (): Promise<void> => {
      const uploaded = [...this.manualTags]
      const body = await seal(this.key, JSON.stringify(uploaded))
      const doc = { v: 1, iv: body.iv, ct: body.ct, updatedAt: new Date().toISOString() }
      this.tagsSha = await this.store.writeText(TAGS_FILE, `${JSON.stringify(doc)}\n`, {
        sha: this.tagsSha ?? undefined,
        message: 'flomo: update tags',
      })
      this.baseTags = uploaded
      this.tagsDirty = !equal(uploaded, this.manualTags)
    }
    try {
      await write()
    } catch (error) {
      if (!(error instanceof GitHubConflictError)) throw error
      this.remoteRevision++
      await this.mergeRemoteTags()
      await write()
    }
  }

  /** Take the remote vocabulary's sha, and its tags that this copy lacks. */
  private async mergeRemoteTags(): Promise<void> {
    const file = await this.store.readText(TAGS_FILE)
    if (!file) { this.tagsSha = null; return }
    const doc = JSON.parse(file.text)
    if (doc?.v !== 1 || !isSealed(doc)) throw new VaultHeaderError('tags.json 结构无法识别。')
    const list: unknown = JSON.parse(await openSealed(this.key, doc))
    if (!Array.isArray(list)) throw new VaultHeaderError('tags.json 结构无法识别。')
    this.tagsSha = file.sha
    const tags = { before: this.baseTags, after: this.manualTags }
    this.manualTags = list.filter((item): item is string => typeof item === 'string')
    this.baseTags = [...this.manualTags]
    this.applyChanges({ memos: [], tags })
  }

  /**
   * List the shard months that exist remotely, without downloading them.
   * @returns month keys and their blob shas.
   */
  async remoteIndex(): Promise<ShardIndex> {
    const entries = await this.store.listDir(DATA_DIR)
    const index: ShardIndex = new Map()
    for (const entry of entries) {
      const match = /^(\d{4}-\d{2})\.json$/.exec(entry.name)
      if (match?.[1]) index.set(match[1], { month: match[1], sha: entry.sha })
    }
    return index
  }
}
