import { useRef, useState } from 'react'
import type { ClipboardEvent, RefObject } from 'react'
import { fileFromImageUrl, insertImageAt, prepareImage, readClipboardImages } from './image-attach.ts'
import type { PastedImage } from './image-attach.ts'
import { mixedClipboard, pasteLink } from './clipboard.ts'
import { insideInlineSpan, isInsideFence } from '@flomo/core'
import type { EditorDrafts } from './editor-drafts.ts'
import { cleanPaste, pasteMarkdown, richPaste } from './smart-edit.ts'

type Insert = (markdown: string) => boolean
export type EditorImages = ReturnType<typeof useEditorImages>

/** One paste/pick pipeline for the composer, cards and individual outline rows. */
export function useEditorImages(
  upload: ((bytes: Uint8Array, mime: string) => Promise<string>) | undefined,
  field: RefObject<HTMLTextAreaElement>,
  commit: (value: string, caret: number, end?: number) => void,
  drafts?: EditorDrafts,
) {
  const picker = useRef<HTMLInputElement>(null)
  // A diary autosave can change the draft base while an upload is pending.
  const latestCommit = useRef(commit)
  latestCommit.current = commit
  const destination = useRef<Insert>()
  const pending = useRef(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const target = (offset?: number): Insert => {
    const el = field.current
    if (!el) return () => false
    const before = el.value
    const from = offset ?? el.selectionStart
    const to = offset ?? el.selectionEnd
    return (snippet) => {
      if (field.current !== el || !el.isConnected) return false
      const { value, selectionStart, selectionEnd } = el
      const next = to === before.length && el.closest('.fl-md-live') && snippet.endsWith(')') ? snippet + '\n' : snippet
      const edit = insertImageAt(value, before, from, to, next)
      if (!edit) return false
      const delta = edit.text.length - value.length
      const map = (p: number) => p >= edit.caret - delta ? p + delta : p <= edit.caret - next.length ? p : edit.caret
      const same = selectionStart === from && selectionEnd === to && value === before
      latestCommit.current(edit.text, same ? edit.caret : map(selectionStart), same ? edit.caret : map(selectionEnd))
      return true
    }
  }

  const attach = async (images: PastedImage[], insert: Insert, parts?: string[] | null) => {
    if (!upload || !images.length) return
    if (pending.current) {
      setError('图片正在上传，请稍后再粘贴。')
      return
    }
    pending.current = true
    setBusy(true)
    setError('')
    try {
      const refs: string[] = []
      for (const [i, image] of images.entries()) {
        refs[i] = ''
        try {
          const file = image.kind === 'file' ? image.file : await fileFromImageUrl(image.url)
          if (!file) {
            if (image.kind === 'remote-url') {
              refs[i] = image.url.replaceAll(')', '%29')
              setError('无法读取原图，已按外部链接插入。可改用截图粘贴。')
            } else setError('无法读取图片，请重新复制。')
            continue
          }
          const prepared = await prepareImage(file)
          if (typeof prepared === 'string') { setError(prepared); continue }
          refs[i] = await upload(prepared.bytes, prepared.mime)
        } catch (error) {
          setError(error instanceof Error ? error.message : '图片上传失败，请重试。')
        }
      }
      const marks = refs.map(ref => ref ? `![图片](${ref})` : '')
      const snippet = parts ? parts.map((text, i) => text + (marks[i] ?? '')).join('') : marks.filter(Boolean).join('\n')
      if (snippet && !insert(snippet)) {
        setError('原来的编辑位置已改变，图片未插入，请重新粘贴。')
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '图片上传失败，请重试。')
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  return {
    available: !!upload, upload, busy, error,
    clearError: () => setError(''),
    paste(event: ClipboardEvent<HTMLTextAreaElement>, insert?: Insert) {
      const images = readClipboardImages(event.clipboardData)
      if (!images.length || !upload) {
        if (insert) return false
        const field = event.currentTarget
        const { value, selectionStart: from, selectionEnd: to } = field
        const text = event.clipboardData.getData('text/plain')
        const tidy = drafts?.preference<boolean>('clean-paste', false) && !isInsideFence(value, from) && !insideInlineSpan(value, from)
        const link = pasteLink(field, text) ?? pasteMarkdown(field, event.clipboardData)
        const raw = link ? link.value.slice(from, link.caret) : text
        const next = tidy ? cleanPaste(raw) : raw
        if (!link && raw === next) return false
        event.preventDefault()
        commit(value.slice(0, from) + next + value.slice(to), from + next.length)
        return true
      }
      event.preventDefault()
      const rich = !insert && richPaste(event.clipboardData, images.length)
      void attach(images, insert ?? target(), rich || mixedClipboard(event.clipboardData, images.length))
      return true
    },
    drop(data: DataTransfer, at?: number | Insert) {
      const images = readClipboardImages(data)
      if (!upload || !images.length) { setError('请拖入图片文件。'); return }
      void attach(images, typeof at === 'function' ? at : target(at))
    },
    pick(insert?: Insert, single = false) {
      destination.current = insert ?? target()
      if (picker.current) picker.current.multiple = !single
      picker.current?.click()
    },
    input: <input type="file" ref={picker} accept="image/*" multiple className="fl-visually-hidden"
      onChange={(e) => {
        const files = Array.from(e.currentTarget.files ?? [])
        e.currentTarget.value = ''
        void attach(files.map((file) => ({ kind: 'file', file })), destination.current ?? target())
        destination.current = undefined
      }} />,
  }
}
