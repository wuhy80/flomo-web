import { GitHubConflictError, RECOMMENDED_MAX_BYTES, type GitHubFile } from './github.ts'
import type { Shard } from './types.ts'
import type { TextStore } from './vault.ts'

export const DATA_DIR = 'data'

/** Raised when the vault header or an encrypted month is malformed. */
export class VaultHeaderError extends Error {
  override readonly name: string = 'VaultHeaderError'
}

/**
 * The wire format changes only if a sealed v1 month exceeds the Contents limit.
 * The v2 month file is both first chunk and commit point. The remaining base64
 * belongs to the same AES-GCM envelope, so no fragment is ever opened separately.
 * Directory names derive from fresh, public IVs. Never follow paths from JSON.
 */
const PART = 990_000
// Bound reads before following a manifest. V8 cannot hold a larger string.
const MAX_STRING_LENGTH = 2 ** 29 - 24
interface SplitMonth {
  v: 2
  month: string
  iv: string
  updatedAt: string
  head: string
  length: number
}
interface Part { path: string; sha: string }
export interface MonthRevision { sha: string; parts: Part[] }

function partName(month: string, iv: string, index: number) {
  const generation = iv.replaceAll('+', '-').replaceAll('/', '_')
  return `parts/${month}/${generation}/${index}.part`
}

function manifest(file: GitHubFile, month: string): SplitMonth | undefined {
  // The common v1 format needs no assembly. Leave its validation to loadFiles.
  if (file.text.startsWith('{"v":1,')) return
  let data: SplitMonth
  try { data = JSON.parse(file.text) } catch { return }
  if (data?.v !== 2) return
  if (data.month !== month || typeof data.iv !== 'string' || !/^[A-Za-z0-9+/]{16}$/.test(data.iv) ||
      typeof data.updatedAt !== 'string' || typeof data.head !== 'string' || data.head.length !== PART ||
      !Number.isSafeInteger(data.length) || data.length <= PART || data.length > MAX_STRING_LENGTH || data.length % 4) {
    throw new VaultHeaderError(`分片 ${month}.json 的索引无效。`)
  }
  return data
}

/** Build cleanup receipts only from a verified shard. SHAs are local bookkeeping,
 * never an authority for which directory to access. */
export function monthRevision(sha: string, shard: Shard & { partShas?: unknown }): MonthRevision {
  const parts: Part[] = []
  if (Array.isArray(shard.partShas) && /^[A-Za-z0-9+/]{16}$/.test(shard.iv) &&
      shard.partShas.length === Math.ceil(shard.ct.length / PART) - 1) {
    for (const [i, value] of shard.partShas.entries()) {
      if (typeof value === 'string' && value) parts.push({
        path: DATA_DIR + '/' + partName(shard.month, shard.iv, i + 1), sha: value,
      })
    }
  }
  return { sha, parts }
}

const complete = (shard: Shard, parts: Part[]) =>
  JSON.stringify({ ...shard, partShas: parts.map(part => part.sha) }) + '\n'

/** Return the same complete ciphertext for warm starts as for cold starts.
 * Keep the root SHA as the sole optimistic write precondition. */
export async function readMonth(store: TextStore, month: string): Promise<GitHubFile | null> {
  const path = `${DATA_DIR}/${month}.json`
  let root = await store.readText(path)
  for (let attempt = 0; root; attempt++) {
    const split = manifest(root, month)
    if (!split) return root
    const parts: Part[] = []
    const chunks = [split.head]
    for (let start = PART; start < split.length; start += PART) {
      const name = DATA_DIR + '/' + partName(month, split.iv, chunks.length)
      const part = await store.readText(name)
      if (!part || part.text.length !== Math.min(PART, split.length - start)) break
      chunks.push(part.text)
      parts.push({ path: name, sha: part.sha })
    }
    if (chunks.length === Math.ceil(split.length / PART)) {
      const shard: Shard = { v: 1, month, iv: split.iv, ct: chunks.join(''), updatedAt: split.updatedAt }
      return { sha: root.sha, text: complete(shard, parts) }
    }
    // A writer replacing this revision can have retired the old pieces.
    const next = attempt === 0 ? await store.readText(path) : null
    if (!next || next.sha === root.sha) throw new VaultHeaderError(`分片 ${month}.json 不完整，请重新同步。`)
    root = next
  }
  return null
}

/** A failed cleanup may leave unreachable ciphertext but cannot undo a save. */
export async function retireParts(store: TextStore, parts: Part[]) {
  if (!store.deleteText) return
  for (const part of parts) {
    try {
      await store.deleteText(part.path, { sha: part.sha, message: 'flomo: retire superseded encrypted part' })
    } catch { break }
  }
}

export async function writeMonth(store: TextStore, shard: Shard, previous?: MonthRevision): Promise<MonthRevision> {
  const { month, iv, ct, updatedAt } = shard
  const path = `${DATA_DIR}/${month}.json`
  const options = { sha: previous?.sha, message: `flomo: update ${month}` }
  const parts: Part[] = []
  let publishing = false
  let sha: string
  // All wire fields are ASCII. The limit is in bytes of the actual JSON file.
  // Avoid serializing large envelopes twice just to measure their size.
  const text = ct.length < RECOMMENDED_MAX_BYTES ? JSON.stringify(shard) + '\n' : null
  if (text !== null && text.length <= RECOMMENDED_MAX_BYTES) {
    sha = await store.writeText(path, text, options)
  } else {
    const index: SplitMonth = { v: 2, month, iv, updatedAt, head: ct.slice(0, PART), length: ct.length }
    try {
      for (let start = PART; start < ct.length; start += PART) {
        const name = DATA_DIR + '/' + partName(month, iv, parts.length + 1)
        const receipt = await store.writeText(name, ct.slice(start, start + PART), {
          message: `flomo: stage ${month} part ${parts.length + 1}`,
        })
        parts.push({ path: name, sha: receipt })
      }
      publishing = true
      sha = await store.writeText(path, JSON.stringify(index) + '\n', {
        ...options, cacheText: complete(shard, parts),
      })
    } catch (error) {
      // A timeout on the root PUT can mean the write actually landed. Never
      // discard the pieces in that case, even when the response was lost.
      if (!publishing || error instanceof GitHubConflictError) await retireParts(store, parts)
      throw error
    }
  }
  if (previous?.parts.length) await retireParts(store, previous.parts)
  return { sha, parts }
}

/** Reinitialization does not know the old key. Copy all parts verbatim, before
 * the caller moves the root, to make the archived data tree self-contained. */
export async function archiveParts(store: TextStore, file: GitHubFile, month: string, dir: string) {
  const parts: Part[] = []
  const split = manifest(file, month)
  if (split) {
    for (let start = PART; start < split.length; start += PART) {
      const name = partName(month, split.iv, parts.length + 1)
      const path = DATA_DIR + '/' + name
      const part = await store.readText(path)
      if (!part || part.text.length !== Math.min(PART, split.length - start)) {
        throw new VaultHeaderError(`分片 ${month}.json 不完整，无法归档。`)
      }
      await store.writeText(dir + '/' + name, part.text, { message: `flomo: archive ${month} part` })
      parts.push({ path, sha: part.sha })
    }
  }
  return parts
}
