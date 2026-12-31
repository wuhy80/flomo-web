import {
  LEARNING_LIMIT, base64ToBytes, dayOf, lessonDay, lessonMemo, parseLesson, parseLinks, readingOf, readings, validLessonDay, withReflection,
  type Memo, type Lesson,
} from '@flomo/core'
import type { FlomoSession } from './session.ts'

// File System Access is an optional enhancement. Directory handles are stored
// by structured clone, never serialized into notes, exports, or URLs.
export interface Inbox extends FileSystemDirectoryHandle {
  queryPermission(options?: { mode: 'read' | 'readwrite' }): Promise<PermissionState>
  requestPermission(options: { mode: 'read' | 'readwrite' }): Promise<PermissionState>
  entries(): AsyncIterable<[string, FileSystemHandle]>
}
export const linkKey = 'daily-learning-inbox'
const importedKey = 'daily-learning-imported'
export const inboxName = 'daily-learning'

export async function handleStore(key: string, value?: Inbox | null): Promise<Inbox | undefined> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open('flomo-learning', 1)
    open.onupgradeneeded = () => open.result.createObjectStore('folders')
    open.onerror = () => reject(open.error)
    open.onsuccess = () => resolve(open.result)
  })
  try {
    return await new Promise<Inbox | undefined>((resolve, reject) => {
      const tx = db.transaction('folders', value === undefined ? 'readonly' : 'readwrite')
      const store = tx.objectStore('folders')
      const read = value === undefined ? store.get(key) : undefined
      if (value === null) store.delete(key)
      else if (value) store.put(value, key)
      tx.oncomplete = () => resolve(read?.result)
      tx.onabort = () => reject(tx.error)
    })
  } finally { db.close() }
}

export function inboxFileDay(name: string) {
  const day = /^(\d{4}-\d\d-\d\d)\.json$/.exec(name)?.[1]
  return day && validLessonDay(day) ? day : undefined
}

export async function folderFiles(folder: Inbox, known: Set<string>, today: string) {
  if (await folder.queryPermission({ mode: 'read' }) !== 'granted') throw new Error('请在收件设置中重新授权文件夹。')
  const files: File[] = []
  for await (const [name, handle] of folder.entries()) {
    const day = inboxFileDay(name)
    if (!day || known.has(day) || day > today || handle.kind !== 'file') continue
    files.push(await (handle as FileSystemFileHandle).getFile())
  }
  return files
}

export async function readIssues(files: readonly File[], today: string) {
  const issues: Lesson[] = []
  const errors: string[] = []
  for (const file of files) {
    try {
      if (file.size > LEARNING_LIMIT) throw new Error('图文包过大')
      const lesson = parseLesson(await file.text())
      const expected = inboxFileDay(file.name)
      if (expected && lesson.date !== expected) throw new Error('日期与文件名不一致')
      if (lesson.date > today) throw new Error('尚未到发行日')
      issues.push(lesson)
    } catch (e) {
      errors.push(file.name + ' · ' + (e instanceof Error ? e.message : '读取失败'))
    }
  }
  return { issues, errors }
}

function knownDays(session: FlomoSession, automatic: boolean) {
  const { memos, trashed } = session.getSnapshot()
  const known = new Set<string>()
  for (const m of [...memos, ...(trashed ?? [])]) {
    const day = lessonDay(m)
    if (day) known.add(day)
    if (m.id.startsWith('learning-')) known.add(m.id.slice(9))
  }
  if (automatic) for (const day of received(session)) known.add(day)
  return known
}

function received(session: FlomoSession): string[] {
  const dates = session.drafts?.preference<unknown>(importedKey, [])
  return Array.isArray(dates) ? dates.filter(d => typeof d === 'string' && validLessonDay(d)) : []
}

export async function receiveIssues(session: FlomoSession, input: Inbox | readonly File[], signal: AbortSignal) {
  const folder = 'queryPermission' in input
  const today = dayOf(new Date())
  const files = folder ? await folderFiles(input, knownDays(session, true), today) : input
  if (!files.length) return { added: 0, updated: 0, skipped: 0, errors: [] as string[] }
  const { issues, errors } = await readIssues(files, today)
  return archiveLessons(session, issues, signal, folder, errors)
}

export function canReceive(session: FlomoSession, signal: AbortSignal) {
  const state = session.getSnapshot()
  if (signal.aborted || state.status !== 'unlocked' || state.preview) return false
  if (session.drafts?.tabNotice) throw new Error('其他标签页有更新，请先保存改动并刷新。')
  if (state.offline || state.authFailed || state.error || state.syncing || state.saving) {
    throw new Error('请先恢复保险库同步，再收取文章。')
  }
  return true
}

// Only enrich an exact, unedited text edition. Preserve the entire feedback
// suffix, and never change a memo with an open draft or user-written content.
function originalEdition(session: FlomoSession, issue: Lesson) {
  if (!issue.illustrations?.length) return undefined
  const bare = lessonMemo(issue)
  const memo = session.getSnapshot().memos.find(m => m.id === bare.id)
  if (!memo || session.drafts?.get('memo:' + bare.id) || memo.editorMode === 'outline') return undefined
  const feedback = readingOf(memo)?.feedback
  if (memo.content === bare.content || (feedback && memo.content === withReflection(readingOf(bare)!, feedback))) {
    return { memo, suffix: memo.content.slice(bare.content.length) }
  }
  return undefined
}

export async function archiveLessons(session: FlomoSession, issues: Lesson[], signal: AbortSignal,
  automatic: boolean, errors: string[] = []) {
  if (!canReceive(session, signal)) return
  const known = knownDays(session, automatic)
  const added: Memo[] = []
  const updates: { id: string; before: string; after: string; date: string }[] = []
  const handled = new Set<string>()
  for (const issue of issues) {
    if (handled.has(issue.date)) continue
    handled.add(issue.date)
    const old = automatic && known.has(issue.date) ? originalEdition(session, issue) : undefined
    if (known.has(issue.date) && !old) continue
    const media: string[] = []
    for (const picture of issue.illustrations ?? []) {
      if (!canReceive(session, signal)) return
      media.push(await session.addImage(base64ToBytes(picture.webp), 'image/webp'))
    }
    if (!canReceive(session, signal)) return
    const memo = lessonMemo(issue, media)
    if (old) {
      updates.push({ id: memo.id, before: old.memo.content, after: memo.content + old.suffix, date: issue.date })
    } else if (!media.length || !knownDays(session, automatic).has(issue.date)) added.push(memo)
  }
  const updated: string[] = []
  for (const change of updates) {
    const current = session.getSnapshot().memos.find(m => m.id === change.id)
    if (current?.content !== change.before || session.drafts?.get('memo:' + change.id)) continue
    session.edit(change.id, change.after, 'markdown')
    updated.push(change.date)
  }
  if (added.length || updated.length) {
    if (added.length) await session.importJson(JSON.stringify(added))
    else await session.save()
    if (signal.aborted || session.getSnapshot().status !== 'unlocked') return
    if (session.getSnapshot().error) throw new Error('文章已读入，尚未同步。请在上方重试保存。')
    const dates = [...new Set([...received(session), ...added.map(m => lessonDay(m)!), ...updated])]
    await session.drafts?.savePreference(importedKey, dates)
  }
  return { added: added.length, updated: updated.length, skipped: issues.length - added.length - updated.length, errors }
}

// Explicit opt-in export: only reviewed terms and ratings. Never include note
// text, diary dates, user answers, IDs, or file paths in the local profile.
export function learningHints(memos: readonly Memo[]) {
  const terms = new Map<string, number>()
  for (const m of memos.filter(m => !lessonDay(m)).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 80)) {
    for (const word of new Set([...m.tags, ...parseLinks(m.content)])) {
      if (/^(日记|每日认知|认知领域)(\/|$)/.test(word) || word.length > 24 || !/^[\p{L}\p{N}· /_-]+$/u.test(word)) continue
      terms.set(word, (terms.get(word) ?? 0) + 1)
    }
  }
  return {
    interests: [...terms].sort((a, b) => b[1] - a[1]).slice(0, 15).map(([word]) => word),
    recent: readings(memos).slice(0, 30).map(r => ({ concept: r.concept.slice(0, 36), rating: r.feedback?.rating })),
  }
}

export async function writeHints(folder: Inbox, profile: ReturnType<typeof learningHints>) {
  if (await folder.requestPermission({ mode: 'readwrite' }) !== 'granted') throw new Error('未获写入授权，未更新线索。')
  const file = await folder.getFileHandle('profile.json', { create: true })
  const writable = await file.createWritable()
  try {
    await writable.write(JSON.stringify(profile, null, 2))
    await writable.close()
  } catch (error) {
    await writable.abort().catch(() => {})
    throw error
  }
}
