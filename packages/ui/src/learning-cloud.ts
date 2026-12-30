import {
  CHANNEL_FILE, dayOf, decryptEdition, parseChannel, readerKey, registerReader,
  type FlomoVault, type Lesson, type TextStore,
} from '@flomo/core'
import { archiveLessons, canReceive } from './learning-inbox.ts'
import type { FlomoSession } from './session.ts'

/** A delivery request in the private repository opts this vault into pairing.
 * The transport reads one small manifest, not the entire history. Only remove
 * dates from the queue after the encrypted monthly archive is durable. */
export async function receiveCloud(session: FlomoSession, vault: FlomoVault, store: TextStore, signal: AbortSignal) {
  const ready = () => !vault.hasPendingWrites && canReceive(session, signal)
  if (!ready()) return
  const file = await store.readText(CHANNEL_FILE)
  if (!ready()) return
  if (!file) return { connected: false, message: '' }
  const channel = parseChannel(file.text)
  const save = (next: typeof channel) => store.writeText(CHANNEL_FILE, JSON.stringify(next), {
    sha: file.sha, message: 'flomo: update encrypted reading delivery',
  })
  if (!channel.receiver) {
    const next = await registerReader(channel, vault)
    if (!ready()) return
    await save(next)
    return { connected: true, message: '已启用加密投递，等待 Codex 发送文章。' }
  }
  const today = dayOf(new Date())
  const pending = channel.pending.filter(day => day <= today).sort().reverse()
  if (!pending.length) return { connected: true, message: '' }
  const key = await readerKey(channel, vault)
  const lessons: Lesson[] = []
  const failed: string[] = []
  for (const day of pending.slice(0, 10)) {
    if (!ready()) return
    try {
      const doc = await store.readText('learning/issues/' + day + '.json')
      if (!doc) throw new Error('尚未收到')
      lessons.push(await decryptEdition(doc.text, key, channel.id, day))
      if (lessons.length === 5) break
    } catch { failed.push(day) }
  }
  if (!ready()) return
  const result = await archiveLessons(session, lessons, signal, true)
  if (!result || !ready()) return
  const done = new Set(lessons.map(l => l.date))
  if (done.size) await save({ ...channel, pending: channel.pending.filter(day => !done.has(day)) })
  const message = [
    result.added ? '已归档 ' + result.added + ' 篇' : '',
    result.updated ? '已为 ' + result.updated + ' 篇补充配图' : '',
    failed.length ? failed.slice(0, 2).join('、') + ' 未能读取，稍后重试' : '',
  ].filter(Boolean).join(' · ')
  return { connected: true, message }
}
