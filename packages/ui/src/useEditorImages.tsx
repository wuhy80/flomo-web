import { useRef, useState } from 'react'
import type { ClipboardEvent, RefObject } from 'react'
import { fileFromImageUrl, insertImageAt, prepareImage, readClipboardImages } from './image-attach.ts'
import type { PastedImage } from './image-attach.ts'

type Insert = (markdown: string) => boolean
export type EditorImages = ReturnType<typeof useEditorImages>

/** One paste/pick pipeline for the composer, cards and individual outline rows. */
export function useEditorImages(
  upload: ((bytes: Uint8Array, mime: string) => Promise<string>) | undefined,
  field: RefObject<HTMLTextAreaElement>,
  commit: (value: string, caret: number) => void,
) {
  const picker = useRef<HTMLInputElement>(null)
  const destination = useRef<Insert>()
  const pending = useRef(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const insertMarkdown: Insert = (snippet) => {
    const el = field.current
    if (!el) return false
    const { value, selectionStart, selectionEnd } = el
    // At the end of a Markdown document leave the caret below the image so
    // in-place preview can display it immediately. Never split surrounding text.
    const next = selectionEnd === value.length && el.closest('.fl-md-live') ? snippet + '\n' : snippet
    const edit = insertImageAt(value, value, selectionStart, selectionEnd, next)!
    commit(edit.text, edit.caret)
    return true
  }

  const attach = async (images: PastedImage[], insert: Insert) => {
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
      for (const image of images) {
        const file = image.kind === 'file' ? image.file : await fileFromImageUrl(image.url)
        if (!file) {
          if (image.kind === 'remote-url') {
            refs.push(image.url)
            setError('无法读取原图，已按外部链接插入。可改用截图粘贴。')
          } else setError('无法读取图片，请重新复制。')
          continue
        }
        const prepared = await prepareImage(file)
        if (typeof prepared === 'string') { setError(prepared); continue }
        refs.push(await upload(prepared.bytes, prepared.mime))
      }
      if (refs.length && !insert(refs.map((ref) => `![图片](${ref})`).join('\n'))) {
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
    available: !!upload, busy, error,
    clearError: () => setError(''),
    paste(event: ClipboardEvent<HTMLTextAreaElement>, insert: Insert = insertMarkdown) {
      if (!upload) return false
      const images = readClipboardImages(event.clipboardData)
      if (!images.length) return false
      event.preventDefault()
      void attach(images, insert)
      return true
    },
    pick(insert: Insert = insertMarkdown) {
      destination.current = insert
      picker.current?.click()
    },
    input: <input type="file" ref={picker} accept="image/*" multiple className="fl-visually-hidden"
      onChange={(e) => {
        const files = Array.from(e.currentTarget.files ?? [])
        e.currentTarget.value = ''
        void attach(files.map((file) => ({ kind: 'file', file })), destination.current ?? insertMarkdown)
        destination.current = undefined
      }} />,
  }
}
