import { Zip, ZipPassThrough } from 'fflate'
import { mapMemoImages, outlineText, storedImage } from '@flomo/core'
import type { ArchiveWriter, Memo } from '@flomo/core'
import type { FlomoSession } from './session.ts'
import { diaryDayOf } from './views.ts'
import { withoutDate } from './diary-review.ts'

/** Build ZIP entries in order without retaining another full copy of all media. */
export async function archiveBlob(build: (writer: ArchiveWriter) => Promise<void>,
  progress: ArchiveWriter['progress'], signal: AbortSignal) {
  const chunks: BlobPart[] = []
  let size = 0, count = 0
  const zip = new Zip((err, bytes) => {
    if (err) throw err
    size += bytes.length
    if (size > 0xf0000000) throw Error('文件超过 ZIP 容量，请分段导出。')
    chunks.push(new Blob([bytes as Uint8Array<ArrayBuffer>]))
  })
  try {
    await build({ signal, progress, write(path, data) {
      signal.throwIfAborted()
      if (++count >= 65535) throw Error('文件数量超出 ZIP 容量，请分段导出。')
      const file = new ZipPassThrough(path)
      zip.add(file)
      file.push(data, true)
    } })
    signal.throwIfAborted()
    zip.end()
    return new Blob(chunks, { type: 'application/zip' })
  } finally { zip.terminate() }
}

export function datedNotes(memos: readonly Memo[], period: string) {
  return memos.flatMap(memo => [...new Set(memo.tags.map(diaryDayOf))].flatMap(day =>
    day && day.startsWith(period) ? [{ day, memo }] : []))
    .sort((a, b) => a.day.localeCompare(b.day) || a.memo.createdAt.localeCompare(b.memo.createdAt))
}

const extensions: Record<string, string> = {
  'image/png': 'png', 'image/webp': 'webp', 'image/jpeg': 'jpg', 'image/gif': 'gif',
  'image/svg+xml': 'svg', 'image/avif': 'avif', 'image/bmp': 'bmp',
}

/** Export all matching saved records, including additional legacy entries on the same day. */
export async function exportDiaries(notes: ReturnType<typeof datedNotes>, images: boolean,
  read: FlomoSession['readImage'], { signal, progress, write }: ArchiveWriter) {
  const paths = new Map<string, string>()
  if (images) for (const { memo } of notes) mapMemoImages(memo, ref => {
    if (storedImage(ref)) paths.set(ref, ref)
    return ref
  })
  let done = 0
  progress(0, paths.size)
  for (const ref of paths.keys()) {
    signal.throwIfAborted()
    const { bytes, mime } = await read(ref)
    const path = 'images/' + String(++done).padStart(4, '0') + '.' + (extensions[mime] ?? 'bin')
    write(path, bytes)
    paths.set(ref, path)
    progress(done, paths.size)
  }
  const index: string[] = ['# 日记目录', '']
  const encoder = new TextEncoder()
  let previous = '', n = 0
  for (const { day, memo } of notes) {
    signal.throwIfAborted()
    n = day === previous ? n + 1 : 1
    previous = day
    const name = day + (n > 1 ? '-' + n : '') + '.md'
    const entry = mapMemoImages(memo, ref => paths.get(ref) ?? ref)
    const body = outlineText(withoutDate(day, entry.content).text, true)
    const extra = (entry.images ?? []).map(ref => '![附件](' + ref + ')')
    write(name, encoder.encode(['# ' + day, body, ...extra].join('\n\n') + '\n'))
    index.push('- [' + day + (n > 1 ? ' · ' + n : '') + '](' + name + ')')
  }
  write('目录.md', encoder.encode(index.join('\n') + '\n'))
}
