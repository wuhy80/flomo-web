import { GitHubConflictError, RECOMMENDED_MAX_BYTES, type GitHubFile } from './github.ts'
import { isSealed, open, seal, type Sealed } from './crypto.ts'
import type { Memo, Shard } from './types.ts'
import type { TextStore } from './vault.ts'

export const DATA_DIR = 'data'

/** Raised when the vault header or an encrypted month is malformed. */
export class VaultHeaderError extends Error {
  override readonly name: string = 'VaultHeaderError'
}

/**
 * v1 is a single envelope. v2 splits one oversized envelope. v3 is an
 * authenticated list of independently sealed, immutable groups. Its public
 * descriptors let locked clients fetch or archive every piece without a key.
 * Neither the index nor any path discloses memo ids, titles or tags.
 */
const PART = 990_000
// About 256 KB after base64. One large note can exceed the group budget.
const GROUP_BYTES = 192_000
// Keep even a fragmented manifest (plus its sealed copy) under the Contents limit.
const MAX_GROUPS = 6144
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
interface Descriptor { iv: string; length: number }
interface GroupIndex {
  v: 3
  month: string
  updatedAt: string
  groups: Descriptor[]
  proof: Sealed
}
interface Payload { ct: string; shas: string[] }
interface Group extends Payload { iv: string; memos: Memo[] }
interface Part { path: string; sha: string }
export interface MonthRevision { sha: string; parts: Part[]; groups?: Group[] }
type Manifest = SplitMonth | GroupIndex

function partName(month: string, iv: string, index: number) {
  const generation = iv.replaceAll('+', '-').replaceAll('/', '_')
  return `parts/${month}/${generation}/${index}.part`
}

function invalid(month: string): never {
  throw new VaultHeaderError(`分片 ${month}.json 的索引无效。`)
}

function validPart(ref: Descriptor) {
  return typeof ref?.iv === 'string' && /^[A-Za-z0-9+/]{16}$/.test(ref.iv) &&
    Number.isSafeInteger(ref.length) && ref.length > 0 && ref.length <= MAX_STRING_LENGTH && ref.length % 4 === 0
}

function checkIndex(index: GroupIndex, month: string) {
  if (index.month !== month || typeof index.updatedAt !== 'string' || !isSealed(index.proof) ||
      !Array.isArray(index.groups) || !index.groups.length || index.groups.length > MAX_GROUPS) invalid(month)
  let total = 0
  const seen = new Set<string>()
  for (const ref of index.groups) {
    if (!validPart(ref) || seen.has(ref.iv) || (total += ref.length) > MAX_STRING_LENGTH) invalid(month)
    seen.add(ref.iv)
  }
}

const indexText = (index: Omit<GroupIndex, 'proof'>) =>
  JSON.stringify([3, index.month, index.updatedAt, index.groups.map(g => [g.iv, g.length])])

function manifest(file: GitHubFile, month: string): Manifest | undefined {
  // The common v1 format needs no assembly. Leave its validation to loadFiles.
  if (file.text.startsWith('{"v":1,')) return
  let data: Manifest
  try { data = JSON.parse(file.text) } catch { return }
  if (data?.v === 3) {
    checkIndex(data, month)
    return data
  }
  if (data?.v !== 2) return
  if (data.month !== month || !validPart(data) || typeof data.updatedAt !== 'string' ||
      typeof data.head !== 'string' || data.head.length !== PART || data.length <= PART) invalid(month)
  return data
}

/** Build cleanup receipts only from a verified shard. SHAs are local bookkeeping,
 * never an authority for which directory to access. */
function monthRevision(sha: string, shard: Shard & { partShas?: unknown }): MonthRevision {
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

const complete = (shard: Shard, partShas: string[]) =>
  JSON.stringify({ ...shard, partShas }) + '\n'

const expanded = (index: GroupIndex, groups: Payload[]) =>
  JSON.stringify({ ...index, payloads: groups.map(({ ct, shas }) => ({ ct, shas })) }) + '\n'

function partsOf(month: string, groups: Group[]) {
  return groups.flatMap(group => group.shas.map((sha, i) =>
    ({ path: DATA_DIR + '/' + partName(month, group.iv, i), sha })))
}

function validPayload(payload: Payload | undefined, ref: Descriptor): payload is Payload {
  return typeof payload?.ct === 'string' && payload.ct.length === ref.length &&
    Array.isArray(payload.shas) && payload.shas.length === Math.ceil(ref.length / PART) &&
    payload.shas.every(sha => typeof sha === 'string')
}

/** Cached payloads are transport hints only. Authentication still happens in
 * openMonth before a single memo or cleanup receipt can reach the live vault. */
function hints(previous?: GitHubFile | MonthRevision) {
  const result = new Map<string, Payload>()
  if (!previous) return result
  if ('text' in previous) {
    try {
      const index: GroupIndex & { payloads: Payload[] } = JSON.parse(previous.text)
      if (index?.v === 3) index.groups.forEach((g, i) => result.set(g.iv, index.payloads[i]!))
    } catch { result.clear() }
  } else {
    for (const group of previous.groups ?? []) result.set(group.iv, group)
  }
  return result
}

async function assemble(store: TextStore, index: Manifest, previous?: GitHubFile | MonthRevision) {
  const cached = index.v === 3 ? hints(previous) : undefined
  const payloads: Payload[] = []
  for (const ref of index.v === 3 ? index.groups : [index]) {
    const hit = cached?.get(ref.iv)
    if (validPayload(hit, ref)) {
      payloads.push(hit)
      continue
    }
    const chunks = index.v === 2 ? [index.head] : []
    const shas: string[] = []
    for (let start = chunks.length * PART; start < ref.length; start += PART) {
      const path = DATA_DIR + '/' + partName(index.month, ref.iv, chunks.length)
      const part = await store.readText(path)
      if (!part || part.text.length !== Math.min(PART, ref.length - start)) return
      chunks.push(part.text)
      shas.push(part.sha)
    }
    payloads.push({ ct: chunks.join(''), shas })
  }
  if (index.v === 3) return expanded(index, payloads)
  const { iv, month, updatedAt } = index
  const { ct, shas } = payloads[0]!
  return complete({ v: 1, month, iv, ct, updatedAt }, shas)
}

/** Return the same complete ciphertext for warm starts as for cold starts.
 * Keep the root SHA as the sole optimistic write precondition. */
export async function readMonth(store: TextStore, month: string, previous?: GitHubFile | MonthRevision): Promise<GitHubFile | null> {
  const path = `${DATA_DIR}/${month}.json`
  let root = await store.readText(path)
  for (let attempt = 0; root; attempt++) {
    const split = manifest(root, month)
    if (!split) return root
    const text = await assemble(store, split, previous)
    if (text) return { sha: root.sha, text }
    // A writer replacing this revision can have retired the old pieces.
    const next = attempt === 0 ? await store.readText(path) : null
    if (!next || next.sha === root.sha) throw new VaultHeaderError(`分片 ${month}.json 不完整，请重新同步。`)
    root = next
  }
  return null
}

async function decodeMemos(key: CryptoKey, body: Sealed): Promise<Memo[]> {
  const memos = JSON.parse(await open(key, body))
  if (!Array.isArray(memos)) throw new VaultHeaderError('分片内容无法识别。')
  return memos
}

export async function openMonth(key: CryptoKey, month: string, file: GitHubFile,
  previous?: MonthRevision): Promise<MonthRevision & { memos: Memo[] }> {
  const data: (Shard & { partShas?: unknown }) | (GroupIndex & { payloads: Payload[] }) = JSON.parse(file.text)
  if (data?.v === 1 && isSealed(data)) {
    const memos = await decodeMemos(key, data)
    return { ...monthRevision(file.sha, { ...data, month }), memos }
  }
  if (data?.v !== 3 || !Array.isArray(data.payloads) || data.payloads.length !== data.groups?.length) invalid(month)
  checkIndex(data, month)
  if (await open(key, data.proof) !== indexText(data)) invalid(month)
  const prior = new Map(previous?.groups?.map(group => [group.iv, group]))
  const groups: Group[] = []
  for (const [i, ref] of data.groups.entries()) {
    const payload = data.payloads[i]
    if (!validPayload(payload, ref)) invalid(month)
    const { ct, shas } = payload
    const old = prior.get(ref.iv)
    const memos = old?.ct === ct ? old.memos : await decodeMemos(key, { iv: ref.iv, ct })
    groups.push({ iv: ref.iv, ct, shas, memos })
  }
  return { sha: file.sha, groups, parts: partsOf(month, groups), memos: groups.flatMap(g => g.memos) }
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

interface Plan { memos: Memo[]; bytes: number; reuse?: Group }

/** Preserve group boundaries across edits. Repacking by absolute offsets would
 * make one insertion near the start of a month invalidate every later group.
 * Only new notes may extend the tail to avoid a new file per short capture. */
function partition(memos: Memo[], prior?: Group[]): Plan[] {
  if (memos.length < 2) return []
  const plans: Plan[] = []
  const remaining = new Map(memos.map(memo => [memo.id, memo]))
  const encoder = new TextEncoder()
  function append(memo: Memo, extendTail: boolean) {
    const size = 1 + encoder.encode(JSON.stringify(memo)).length
    let last = plans.at(-1)
    if (!last || last.bytes + size > GROUP_BYTES || (last.reuse && !extendTail)) {
      last = { memos: [], bytes: 1 }
      plans.push(last)
    } else if (last.reuse) {
      last.memos = last.memos.slice()
      delete last.reuse
    }
    last.memos.push(memo)
    last.bytes += size
  }
  for (const group of prior ?? []) {
    const current: Memo[] = []
    for (const old of group.memos) {
      const now = remaining.get(old.id)
      if (now) current.push(now)
      remaining.delete(old.id)
    }
    if (current.length === group.memos.length && current.every((memo, i) => memo === group.memos[i])) {
      // Approximate the plaintext upper bound from the already sealed length.
      plans.push({ memos: current, bytes: group.ct.length * 3 / 4 - 16, reuse: group })
    } else {
      for (const memo of current) append(memo, false)
    }
  }
  for (const memo of remaining.values()) append(memo, true)
  // A pathological series of deletes could leave too many near-empty groups.
  if (prior && plans.length > MAX_GROUPS) return partition(memos)
  return plans
}

/** Reuse only acknowledged ciphertext. Every new piece gets a fresh path,
 * and only a successful conditional root PUT can make a group visible. */
export async function writeMonth(store: TextStore, key: CryptoKey, month: string, memos: Memo[],
  previous?: MonthRevision): Promise<MonthRevision> {
  const plans = partition(memos, previous?.groups)
  const updatedAt = new Date().toISOString()
  // Separate edits can leave several reusable groups small enough to collapse.
  if (plans.length < 2 || plans.reduce((bytes, plan) => bytes + plan.bytes, 0) <= GROUP_BYTES) {
    const body = await seal(key, JSON.stringify(memos))
    return writeSingle(store, { v: 1, month, ...body, updatedAt }, previous)
  }
  if (plans.length > MAX_GROUPS) invalid(month)
  const staged: Part[] = []
  const groups: Group[] = []
  let publishing = false
  let sha: string
  try {
    for (const plan of plans) {
      if (plan.reuse) {
        groups.push(plan.reuse)
        continue
      }
      const { iv, ct } = await seal(key, JSON.stringify(plan.memos))
      const shas: string[] = []
      for (let start = 0; start < ct.length; start += PART) {
        const path = DATA_DIR + '/' + partName(month, iv, shas.length)
        const receipt = await store.writeText(path, ct.slice(start, start + PART), {
          message: `flomo: stage encrypted ${month} group`,
        })
        staged.push({ path, sha: receipt })
        shas.push(receipt)
      }
      groups.push({ iv, ct, shas, memos: plan.memos })
    }
    const contents = { v: 3 as const, month, updatedAt, groups: groups.map(g => ({ iv: g.iv, length: g.ct.length })) }
    const index = { ...contents, proof: await seal(key, indexText(contents)) }
    checkIndex(index, month)
    const cacheText = expanded(index, groups)
    publishing = true
    sha = await store.writeText(`${DATA_DIR}/${month}.json`, JSON.stringify(index) + '\n', {
      sha: previous?.sha, message: `flomo: update ${month}`, cacheText,
    })
  } catch (error) {
    // A lost root response is ambiguous. Never delete possibly live ciphertext.
    if (!publishing || error instanceof GitHubConflictError) await retireParts(store, staged)
    throw error
  }
  const parts = partsOf(month, groups)
  if (previous?.parts.length) {
    const kept = new Set(parts.map(p => p.path))
    await retireParts(store, previous.parts.filter(p => !kept.has(p.path)))
  }
  return { sha, parts, groups }
}

async function writeSingle(store: TextStore, shard: Shard, previous?: MonthRevision): Promise<MonthRevision> {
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
        ...options, cacheText: complete(shard, parts.map(part => part.sha)),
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
  if (!split) return parts
  for (const ref of split.v === 2 ? [split] : split.groups) {
    for (let start = split.v === 2 ? PART : 0; start < ref.length; start += PART) {
      const name = partName(month, ref.iv, start / PART)
      const path = DATA_DIR + '/' + name
      const part = await store.readText(path)
      if (!part || part.text.length !== Math.min(PART, ref.length - start)) {
        throw new VaultHeaderError(`分片 ${month}.json 不完整，无法归档。`)
      }
      await store.writeText(dir + '/' + name, part.text, { message: `flomo: archive ${month} part` })
      parts.push({ path, sha: part.sha })
    }
  }
  return parts
}
