/**
 * One memo in the feed, with inline editing.
 *
 * The body is rendered from the core tokenizer, so a `#tag` or a `[[link]]` here
 * is guaranteed to be exactly what the tag index and the link resolver saw.
 *
 * @module @flomo/ui/MemoItem
 */

import type * as React from 'react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ChangeEvent, ClipboardEvent, KeyboardEvent, MouseEvent } from 'react'

import { FormatToolsBar } from './FormatTools.tsx'
import { continueListOnEnter, createFormatTools, flipTaskLine } from './format-tools.ts'
import { fileFromImageUrl, prepareImage, readClipboardImages } from './image-attach.ts'
import type { PreparedImage } from './image-attach.ts'
import { TableEditor, useTableTool } from './TableEditor.tsx'

import { clockOf, dayOf } from '@flomo/core'
import type { Memo } from '@flomo/core'

import { MarkdownBody } from './MarkdownBody.tsx'

export interface MemoItemProps {
  memo: Memo
  /** Commit an edited body. */
  onEdit: (id: string, content: string) => void
  /** Delete the memo. */
  onRemove: (id: string) => void
  /** Toggle the pinned flag. */
  onPin: (id: string) => void
  /** Navigate to a tag. */
  onTagClick: (tag: string) => void
  /** Navigate to what a `[[link]]` resolves to. */
  onLinkClick: (target: string) => void
  /** Open this memo's detail page. */
  onOpen: (id: string) => void
  /** Start composing an annotation that references this memo. */
  onAnnotate: (memo: Memo) => void
  /** Fetches and decrypts one attached image. Absent: attachments render inert. */
  readImage?: (ref: string) => Promise<{ bytes: Uint8Array; mime: string }>
  /**
   * Uploads one image while editing, so a paste inside the editor behaves like a
   * paste in the capture box. Absent on backends without media support, which
   * hides the button and leaves a paste to the browser's default.
   */
  onAddImage?: (bytes: Uint8Array, mime: string) => Promise<string>
  /**
   * Open this memo straight in its editor instead of waiting for the 编辑
   * button. The host flips this on for a request (the 日记 button does it for
   * today's memo) and clears it through {@link onEditingStarted}.
   */
  startEditing?: boolean
  /** Called once a {@link startEditing} request has been honoured. */
  onEditingStarted?: () => void
}

/**
 * One attached image, decrypted on demand.
 *
 * The ref alone carries no pixels — the bytes come out of the vault's media
 * directory through the session, and the object URL is revoked the moment this
 * tile leaves the feed, so a long session does not accumulate blobs.
 * @param props - the media ref and the decrypting loader.
 * @returns the image tile.
 */
function AttachedImage({
  mediaRef,
  readImage,
}: {
  /** The media reference; named mediaRef because `ref` belongs to React. */
  mediaRef: string
  readImage: (ref: string) => Promise<{ bytes: Uint8Array; mime: string }>
}): React.ReactElement {
  const [src, setSrc] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let revoked: string | null = null
    let live = true
    readImage(mediaRef)
      .then(({ bytes, mime }) => {
        if (!live) return
        revoked = URL.createObjectURL(new Blob([bytes as unknown as BlobPart], { type: mime }))
        setSrc(revoked)
      })
      .catch(() => {
        if (live) setFailed(true)
      })
    return () => {
      live = false
      if (revoked !== null) URL.revokeObjectURL(revoked)
    }
  }, [mediaRef, readImage])

  if (failed) return <span className="fl-memo-image fl-memo-image-failed">图片加载失败</span>
  if (src === null) return <span className="fl-memo-image fl-memo-image-loading" />
  return <img className="fl-memo-image" src={src} alt="笔记附件" loading="lazy" />
}

export function MemoItem({
  memo,
  onEdit,
  onRemove,
  onPin,
  onTagClick,
  onLinkClick,
  onOpen,
  onAnnotate,
  readImage,
  onAddImage,
  startEditing = false,
  onEditingStarted,
}: MemoItemProps): React.ReactElement {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(memo.content)
  const [confirmingDelete, setConfirmingDelete] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const [busyImage, setBusyImage] = useState(false)
  const [imageError, setImageError] = useState<string | null>(null)
  const menuWrap = useRef<HTMLDivElement>(null)
  const editArea = useRef<HTMLTextAreaElement>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  /** Whether the current startEditing flag has already been honoured. */
  const editRequestHonoured = useRef(false)

  // The edit box grows with its draft, exactly like the capture box does: an
  // auto-height pass on every draft change, capped by the stylesheet.
  useEffect(() => {
    const el = editArea.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${el.scrollHeight}px`
  }, [draft, editing])

  // The more-menu closes on any click outside the card and resets its delete
  // confirmation, so abandoning the menu never leaves an armed delete behind.
  useEffect(() => {
    if (!menuOpen) return undefined
    const close = (event: PointerEvent) => {
      if (menuWrap.current && !menuWrap.current.contains(event.target as Node)) {
        setMenuOpen(false)
        setConfirmingDelete(false)
      }
    }
    document.addEventListener('pointerdown', close)
    return () => document.removeEventListener('pointerdown', close)
  }, [menuOpen])

  /** Clipboard with a textarea fallback for restricted contexts. */
  const copyText = useCallback(async (value: string): Promise<void> => {
    try {
      await navigator.clipboard.writeText(value)
    } catch {
      const helper = document.createElement('textarea')
      helper.value = value
      document.body.appendChild(helper)
      helper.select()
      document.execCommand('copy')
      helper.remove()
    }
  }, [])

  /** The per-note link the more-menu's 复制链接 hands out. */
  const shareLink =
    typeof location === 'undefined' ? '' : `${location.origin}${location.pathname}#memo=${memo.id}`

  /** Share through the system sheet when there is one, else copy. */
  const shareMemo = useCallback(async (): Promise<void> => {
    if (typeof navigator !== 'undefined' && navigator.share !== undefined) {
      try {
        await navigator.share({ text: memo.content })
        return
      } catch {
        return // a dismissed share sheet is not an error
      }
    }
    await copyText(memo.content)
  }, [memo.content, copyText])

  // The editor shares the capture box's toolbar: same transforms, bound to the
  // edit textarea, with the draft as the value they rewrite.
  const commitDraft = useCallback((next: string, caret: number) => {
    setDraft(next)
    requestAnimationFrame(() => {
      editArea.current?.setSelectionRange(caret, caret)
    })
  }, [])
  const tools = useMemo(() => createFormatTools(() => editArea.current, commitDraft), [commitDraft])
  const tableTool = useTableTool(() => editArea.current, commitDraft)

  /** Insert a run of text at the caret, keeping the draft and caret in step. */
  const insertAtCaret = useCallback(
    (snippet: string) => {
      const el = editArea.current
      if (el === null) return
      const start = el.selectionStart ?? el.value.length
      const end = el.selectionEnd ?? start
      const base = el.value
      commitDraft(base.slice(0, start) + snippet + base.slice(end), start + snippet.length)
    },
    [commitDraft],
  )

  /**
   * Upload images and inline them where the caret is.
   *
   * The editor had no way to attach anything, which made "edit this memo and add
   * a picture" require deleting and retyping it. This is the same pipeline the
   * capture box uses, against the same session.
   */
  const attachFiles = useCallback(
    async (files: Iterable<File>): Promise<void> => {
      if (onAddImage === undefined) return
      const prepared: PreparedImage[] = []
      let refusal: string | null = null
      for (const file of files) {
        const result = await prepareImage(file)
        if (typeof result === 'string') refusal = result
        else prepared.push(result)
      }
      setImageError(refusal)
      if (prepared.length === 0) return
      setBusyImage(true)
      try {
        const refs: string[] = []
        for (const image of prepared) {
          refs.push(await onAddImage(image.bytes, image.mime))
        }
        insertAtCaret(refs.map((ref) => `![图片](${ref})`).join('\n'))
      } catch (error) {
        setImageError(error instanceof Error ? error.message : '图片上传失败，请重试。')
      } finally {
        setBusyImage(false)
      }
    },
    [onAddImage, insertAtCaret],
  )

  /**
   * Handle an image pasted into the editor.
   *
   * Mirrors the capture box: real files, `data:` URLs from copied HTML and
   * remote URLs are all accepted; only an unfetchable remote image falls back to
   * a markdown link.
   */
  const onPaste = useCallback(
    (event: ClipboardEvent<HTMLTextAreaElement>): void => {
      if (onAddImage === undefined) return
      const pasted = readClipboardImages(event.clipboardData)
      if (pasted.length === 0) return
      event.preventDefault()
      void (async () => {
        const files: File[] = []
        const links: string[] = []
        for (const image of pasted) {
          if (image.kind === 'file') {
            files.push(image.file)
            continue
          }
          const file = await fileFromImageUrl(image.url)
          if (file !== null) files.push(file)
          else if (image.kind === 'remote-url') links.push(image.url)
        }
        if (files.length > 0) await attachFiles(files)
        if (links.length > 0) {
          insertAtCaret(links.map((url) => `![图片](${url})`).join('\n'))
          setImageError(
            '这张图来自别的网站，浏览器不允许直接抓取（CORS），已按远程链接插入。',
          )
        }
      })()
    },
    [onAddImage, attachFiles, insertAtCaret],
  )

  const onPickFiles = useCallback(
    (event: ChangeEvent<HTMLInputElement>): void => {
      void attachFiles(event.target.files ?? [])
      event.target.value = ''
    },
    [attachFiles],
  )

  const beginEdit = useCallback(() => {
    setDraft(memo.content)
    setEditing(true)
  }, [memo.content])

  // A host can ask for the editor directly — the 日记 button does, so today's
  // diary is editable the moment it appears. Honour each request once (the ref
  // survives the flag staying true) and report back so the host can clear it; a
  // cancelled edit must not reopen on the next render.
  useEffect(() => {
    if (!startEditing) {
      editRequestHonoured.current = false
      return
    }
    if (editRequestHonoured.current) return
    editRequestHonoured.current = true
    if (!editing) beginEdit()
    onEditingStarted?.()
  }, [startEditing, editing, beginEdit, onEditingStarted])

  const commit = useCallback(() => {
    const next = draft.trim()
    if (next.length > 0 && next !== memo.content) onEdit(memo.id, next)
    setEditing(false)
  }, [draft, memo.content, memo.id, onEdit])

  /**
   * Flip one rendered task box back into the source and save it as a real
   * edit: the parser hands the item's line, the `[ ]`/`[x]` there swaps, and
   * the memo goes through the same path an edit does — persisted, not a
   * display-only tick.
   */
  const toggleTask = useCallback(
    (line: number) => {
      const lines = memo.content.split('\n')
      const target = lines[line]
      if (target === undefined) return
      const flipped = flipTaskLine(target)
      if (flipped === null || flipped === target) return
      lines[line] = flipped
      const next = lines.join('\n').trim()
      if (next.length > 0) onEdit(memo.id, next)
    },
    [memo.content, memo.id, onEdit],
  )

  const handleKeyDown = useCallback(
    (event: KeyboardEvent<HTMLTextAreaElement>) => {
      if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
        event.preventDefault()
        commit()
      }
      // The capture box's list continuation, on the same terms: a list line's
      // marker rides the newline, a spent marker retires, fences stay plain.
      if (
        event.key === 'Enter' &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey &&
        !event.shiftKey
      ) {
        const el = editArea.current
        const caret = el?.selectionStart ?? -1
        if (el !== null && caret >= 0 && caret === el.selectionEnd) {
          const next = continueListOnEnter(el.value, caret)
          if (next !== null) {
            event.preventDefault()
            setDraft(next.value)
            requestAnimationFrame(() => {
              editArea.current?.setSelectionRange(next.caret, next.caret)
            })
          }
        }
      }
      if (event.key === 'Escape') {
        event.preventDefault()
        setEditing(false)
      }
    },
    [commit],
  )

  if (editing) {
    return (
      <article className="fl-memo">
        <div className="fl-memo-edit">
          <textarea
            ref={editArea}
            value={draft}
            autoFocus
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={handleKeyDown}
            onPaste={onPaste}
            aria-label="编辑 MEMO"
          />
          <input
            ref={fileInput}
            type="file"
            accept="image/*"
            multiple
            className="fl-visually-hidden"
            onChange={onPickFiles}
          />
          <div className="fl-memo-edit-bar">
            <FormatToolsBar
              tools={tools}
              table={{ onClick: tableTool.openTable }}
              imageSlot={
                onAddImage === undefined ? undefined : (
                  <button
                    type="button"
                    className="fl-tool"
                    title="添加图片"
                    aria-label="添加图片"
                    disabled={busyImage}
                    onClick={() => fileInput.current?.click()}
                  >
                    {busyImage ? (
                      <span className="fl-spinner" />
                    ) : (
                      <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">
                        <rect x="2" y="3" width="12" height="10" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.4" />
                        <circle cx="5.8" cy="6.4" r="1.2" fill="currentColor" />
                        <path d="m4 11.5 3-3 2.2 2.2 1.8-1.8 2 2" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
                      </svg>
                    )}
                  </button>
                )
              }
            />
            <span className="fl-edit-count" aria-hidden="true">
              {draft.length} 字
            </span>
            <span className="fl-memo-edit-actions">
              {imageError !== null ? (
                <span className="fl-attach-error" role="alert">
                  {imageError}
                </span>
              ) : null}
              <button
                type="button"
                className="fl-button fl-button-ghost"
                onClick={() => setEditing(false)}
              >
                取消
              </button>
              <button type="button" className="fl-button fl-button-primary" onClick={commit}>
                保存
              </button>
            </span>
          </div>
        </div>
        {tableTool.dialog !== null ? (
          <TableEditor
            draft={tableTool.dialog.draft}
            replacing={tableTool.dialog.range !== null}
            onApply={tableTool.applyTable}
            onClose={tableTool.closeTable}
          />
        ) : null}
      </article>
    )
  }

  return (
    <article className="fl-memo" data-memo-id={memo.id} ref={menuWrap}>
      <button
        type="button"
        className="fl-more"
        aria-label="更多操作"
        aria-expanded={menuOpen}
        onClick={() => {
          setConfirmingDelete(false)
          setMenuOpen((open) => !open)
        }}
      >
        <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
          <g fill="currentColor">
            <circle cx="3.5" cy="8" r="1.4" />
            <circle cx="8" cy="8" r="1.4" />
            <circle cx="12.5" cy="8" r="1.4" />
          </g>
        </svg>
      </button>

      {menuOpen ? (
        <div className="fl-memo-menu" role="menu" aria-label="笔记操作">
          <button
            type="button"
            role="menuitem"
            className="fl-memo-menu-item"
            onClick={() => {
              void shareMemo()
              setMenuOpen(false)
            }}
          >
            <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">
              <path
                d="M8 10V2.5M5 5l3-3 3 3M3 10.5v2A1.5 1.5 0 0 0 4.5 14h7a1.5 1.5 0 0 0 1.5-1.5v-2"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.4"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
            分享
          </button>
          <button
            type="button"
            role="menuitem"
            className="fl-memo-menu-item"
            onClick={() => {
              beginEdit()
              setMenuOpen(false)
              setConfirmingDelete(false)
            }}
          >
            <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">
              <path
                d="m11.3 2.6 2.1 2.1-8 8L3 13l.3-2.4 8-8Z"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.4"
                strokeLinejoin="round"
              />
            </svg>
            编辑
          </button>
          <button
            type="button"
            role="menuitem"
            className="fl-memo-menu-item"
            onClick={() => {
              void copyText(memo.content)
              setMenuOpen(false)
            }}
          >
            <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">
              <rect
                x="5.5"
                y="5.5"
                width="8"
                height="8"
                rx="1.5"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.4"
              />
              <path
                d="M10.5 5.5v-2A1.5 1.5 0 0 0 9 2H4.5A1.5 1.5 0 0 0 3 3.5V9a1.5 1.5 0 0 0 1.5 1.5h2"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.4"
              />
            </svg>
            复制
          </button>
          <hr className="fl-memo-menu-divider" />
          <button
            type="button"
            role="menuitem"
            className="fl-memo-menu-item"
            onClick={() => {
              onPin(memo.id)
              setMenuOpen(false)
            }}
          >
            {memo.pinned ? '取消置顶' : '置顶'}
          </button>
          <button
            type="button"
            role="menuitem"
            className="fl-memo-menu-item"
            onClick={() => {
              onAnnotate(memo)
              setMenuOpen(false)
            }}
          >
            批注
          </button>
          <button
            type="button"
            role="menuitem"
            className="fl-memo-menu-item"
            onClick={() => {
              onOpen(memo.id)
              setMenuOpen(false)
            }}
          >
            相关笔记
          </button>
          <button
            type="button"
            role="menuitem"
            className="fl-memo-menu-item"
            onClick={() => {
              void copyText(shareLink)
              setMenuOpen(false)
            }}
          >
            复制链接
          </button>
          <hr className="fl-memo-menu-divider" />
          <button
            type="button"
            role="menuitem"
            className={
              confirmingDelete
                ? 'fl-memo-menu-item fl-memo-menu-item-danger'
                : 'fl-memo-menu-item'
            }
            onClick={() => {
              if (confirmingDelete) {
                onRemove(memo.id)
                setMenuOpen(false)
              } else {
                setConfirmingDelete(true)
              }
            }}
          >
            {confirmingDelete ? '确认删除？' : '删除'}
          </button>
          <div className="fl-memo-menu-foot">
            <div>字数统计：{memo.content.length}</div>
            <div>编辑于 {dayOf(memo.updatedAt)}</div>
          </div>
        </div>
      ) : null}

      <div className="fl-memo-head">
        {/* The full stamp sits on the card itself, the way flomo shows it. With
            no day headings above the feed, the date has to live on each note. */}
        <span className="fl-memo-stamp">
          {dayOf(memo.createdAt)} {clockOf(memo.createdAt)}
        </span>
        {memo.pinned ? <span className="fl-memo-pin">已置顶</span> : null}
        {memo.updatedAt !== memo.createdAt ? (
          <span className="fl-memo-edited">已编辑</span>
        ) : null}
      </div>

      {/* Triple-click opens the editor: double-click was one click too easy to
          spend by accident, and `detail` is the browser's own count of
          consecutive clicks. Tags, links and task boxes stop their own clicks,
          so pressing them never stacks toward an edit. */}
      <div className="fl-memo-body" onClick={(event) => { if (event.detail >= 3) beginEdit() }}><MarkdownBody content={memo.content} onTagClick={onTagClick} onLinkClick={onLinkClick} onMemoOpen={onOpen} onTaskToggle={toggleTask} readImage={readImage} /></div>

      {memo.images !== undefined && memo.images.length > 0 ? (
        <div className="fl-memo-images">
          {memo.images.map((ref) =>
            readImage !== undefined ? (
              <AttachedImage key={ref} mediaRef={ref} readImage={readImage} />
            ) : (
              <span key={ref} className="fl-memo-image fl-memo-image-loading" />
            ),
          )}
        </div>
      ) : null}
    </article>
  )
}
