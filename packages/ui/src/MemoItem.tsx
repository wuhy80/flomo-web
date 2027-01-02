/**
 * One memo in the feed, with inline editing.
 *
 * The body is rendered from the core tokenizer, so a `#tag` or a `[[link]]` here
 * is guaranteed to be exactly what the tag index and the link resolver saw.
 *
 * Memoised on purpose. A page holds up to a hundred cards, and without this
 * every one of them re-rendered — re-tokenising every block — for each
 * keystroke in the search box and every other unrelated state change in the
 * shell. Everything a card depends on from outside arrives as a prop: the memo,
 * the handlers, the draft store. So it renders when one of those changes, and
 * not otherwise.
 *
 * @module @flomo/ui/MemoItem
 */

import type * as React from 'react'
import { memo, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'

import { FormatToolsBar } from './FormatTools.tsx'
import { EditorMode, ModeIcon } from './EditorMode.tsx'
import { CompareDraft, ExitDraft, NoteActionsContext, SaveFeedback } from './EditorSafety.tsx'
import { lastPosition, readingAnchor, rememberPosition, restoreReading } from './editor-position.ts'
import { cardCaret, markdownScroller, revealCaret } from './MarkdownLive.tsx'
import { liveRows } from './markdown-live.ts'
import { MarkdownEditor } from './MarkdownEditor.tsx'
import { OutlineEditor } from './OutlineEditor.tsx'
import { createFormatTools, flipTaskLine, trimMemo } from './format-tools.ts'
import { applyTextareaEdit, composing, handleEditorKey } from './textarea-edit.ts'
import { useEditorSuggestions } from './EditorSuggestions.tsx'
import { useEditorCount, useEditorDraft } from './useEditorDraft.ts'
import type { EditorDrafts } from './editor-drafts.ts'
import { memoEditorMode } from './editor-drafts.ts'
import { activeMemo, autoSaveMemo, closeActiveMemo, scheduleMemoSave, type EditMemo } from './memo-autosave.ts'
import { useEditorImages } from './useEditorImages.tsx'
import { ImageOptions } from './ImageSize.tsx'
import { TableEditor, useTableTool } from './TableEditor.tsx'

import { clockOf, dayOf, outlineText } from '@flomo/core'
import type { Memo, TagStat } from '@flomo/core'

import { MarkdownBody, WikiContext, ZoomableImage } from './MarkdownBody.tsx'
import { useVaultImage } from './useVaultImage.ts'
import { minutesForCount, needsOutline, outlineOf, readingMinutes } from './outline.ts'

import { ImageZoom } from './ImageLightbox.tsx'
import { OutlineReader } from './OutlineView.tsx'
import type { FoldState } from './outline-display.ts'

export interface MemoItemProps {
  readOnly?: boolean
  recyclable?: boolean
  resumeMemoId?: string
  reopenTab?: boolean
  /** The secondary pane previews any unsent text before the editor opens. */
  reference?: boolean
  onTabEdit?: (id: string, editing: boolean) => void
  onEditing?: (id: string, open: boolean) => void
  drafts?: EditorDrafts
  knownTags?: readonly TagStat[]
  recentMemos?: readonly Memo[]
  memo: Memo
  /** Commit an edited body. */
  onEdit: EditMemo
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
  /** The memo is on its detail page already, laid out for reading: the card does not offer the way in. */
  reading?: boolean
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
  const { src, failure, placeholder } = useVaultImage(mediaRef, readImage)
  if (failure) return <span className="fl-memo-image fl-memo-image-failed" title={failure}>图片加载失败</span>
  if (src === null) return <span ref={placeholder} className="fl-memo-image fl-memo-image-loading" />
  return <ZoomableImage className="fl-memo-image" src={src} alt="笔记附件" />
}

export const MemoItem = memo(function MemoItem({
  readOnly,
  recyclable,
  resumeMemoId,
  reopenTab,
  reference,
  onTabEdit,
  onEditing,
  drafts,
  knownTags = [],
  recentMemos = [],
  memo,
  onEdit,
  onRemove,
  onPin,
  onTagClick,
  onLinkClick,
  onOpen,
  reading = false,
  onAnnotate,
  readImage,
  onAddImage,
}: MemoItemProps): React.ReactElement {
  const [editing, setEditing] = useState(false)
  const notes = useContext(NoteActionsContext)
  const [exit, setExit] = useState(false)
  const [compare, setCompare] = useState<'stay' | 'close'>()
  const [saved, setSaved] = useState<{ text: string; content: string; automatic: boolean }>()
  const [composingText, setComposingText] = useState(false)
  const changed = useRef(false)
  const resuming = useRef(false)
  const [writing, setWriting] = useState(false)
  const editArea = useRef<HTMLTextAreaElement>(null)
  const editingCard = useRef<HTMLElement>(null)
  const body = useRef<HTMLDivElement>(null)
  const anchor = useRef<ReturnType<typeof readingAnchor>>()
  useLayoutEffect(() => {
    const card = editingCard.current
    if (!writing || !card || !card.showPopover) return
    card.setAttribute('popover', 'manual')
    card.showPopover()
    editArea.current?.focus({ preventScroll: true })
    return () => { card.hidePopover(); card.removeAttribute('popover') }
  }, [writing])
  useLayoutEffect(() => {
    if (editing || !anchor.current || !body.current) return
    restoreReading(body.current, anchor.current)
    anchor.current = undefined
  }, [editing])
  const [folded, changeFolds] = useState<FoldState>([])
  const slot = `memo:${memo.id}`
  const mode = useMemo(() => memoEditorMode(memo, recentMemos, drafts), [memo, recentMemos, drafts])
  const outline = mode === 'outline'
  const editor = useEditorDraft(drafts, slot, memo.content, undefined, mode)
  const insertion = useRef<{ before: string; after: string } | null>(null)
  const { value: draft, setValue } = editor
  const setDraft = useCallback((next: string) => {
    if (!changed.current && drafts?.preference<boolean>('kept:' + slot, false)) {
      void drafts.savePreference('kept:' + slot, null)
    }
    changed.current = true
    setValue(next)
  }, [setValue, drafts, slot])
  const count = useEditorCount(editing ? draft : '', outline, editArea)
  // The chapters the detail page lists beside the memo, which is where the
  // card offers a way in to a long one.
  const chapters = useMemo(() => outlineOf(memo.content), [memo.content])
  const [confirmingDelete, setConfirmingDelete] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const [exportType, setExportType] = useState<'png' | 'pdf'>()
  const [exportView, setExportView] = useState<typeof import('./MemoExport.tsx')>()
  const [exportFailed, setExportFailed] = useState(false)
  const more = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!exportType || exportView) return
    let closed = false
    void import('./MemoExport.tsx').then(view => {
      if (!closed) setExportView(view)
    }).catch(() => {
      if (!closed) { setExportFailed(true); setExportType(undefined) }
    })
    return () => { closed = true }
  }, [exportType, exportView])
  const startExport = (type: 'png' | 'pdf') => {
    setMenuOpen(false)
    setExportFailed(false)
    setExportType(type)
  }
  const menuWrap = useRef<HTMLDivElement>(null)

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
  const commitDraft = useCallback((next: string, caret: number, selectionEnd?: number) => {
    const field = editArea.current
    if (field) applyTextareaEdit(field, { value: next, caret, selectionEnd }, setDraft)
  }, [setDraft])
  const tools = useMemo(() => createFormatTools(() => editArea.current, commitDraft), [commitDraft])
  const tableTool = useTableTool(() => editArea.current, commitDraft)

  const images = useEditorImages(onAddImage, editArea, commitDraft, drafts)
  const { busy: busyImage, error: imageError } = images
  const suggestions = useEditorSuggestions(editArea, commitDraft, knownTags, recentMemos, {
    drafts, memoId: memo.id, createWiki: notes ? topic => notes.create('# ' + topic) : undefined, table: tableTool.openTable, image: images.available && !busyImage ? () => images.pick() : undefined,
  })

  const pendingEdit = useRef<{ content: string; caret: number; cell?: [number, number] }>()
  const markActive = () => {
    if (drafts && drafts.preference<string | null>(activeMemo, null) !== memo.id) {
      void drafts.savePreference(activeMemo, memo.id)
    }
  }
  const beginEdit = (resume = false) => {
    onTabEdit?.(memo.id, true)
    resuming.current = resume
    // Merely revisiting a draft explicitly kept on exit must not publish it.
    changed.current = resume && drafts?.preference<boolean>('kept:' + slot, false) !== true
    setSaved(undefined)
    editor.begin()
    images.clearError()
    markActive()
    setEditing(true)
  }
  useLayoutEffect(() => {
    if (!readOnly && !editing && (reopenTab || (resumeMemoId === memo.id &&
        drafts?.preference<string | null>(activeMemo, null) === memo.id))) beginEdit(true)
  }, [readOnly, resumeMemoId, reopenTab, memo.id, drafts])

  useLayoutEffect(() => {
    if (!editing || !onEditing) return
    onEditing(memo.id, true)
    return () => onEditing(memo.id, false)
  }, [editing, memo.id])

  useLayoutEffect(() => {
    const el = editArea.current
    if (!editing || !el) return
    const target = el.value === pendingEdit.current?.content ? pendingEdit.current : undefined
    pendingEdit.current = undefined
    const last = target ? undefined : lastPosition(drafts, slot, el.value)
    const caret = target?.caret ?? last?.caret ?? 0
    el.focus({ preventScroll: true })
    el.setSelectionRange(caret, caret)
    el.dispatchEvent(new Event('select'))
    if (target?.cell) tableTool.editCell(target.caret, ...target.cell)
    const frame = requestAnimationFrame(() => {
      if (reading && !resuming.current) editingCard.current?.scrollIntoView({ block: 'center', behavior: 'instant' })
    })
    const stop = target || last ? revealCaret(el, last?.offset ?? markdownScroller(el).clientHeight / 3, last?.scroll) : undefined
    return () => {
      cancelAnimationFrame(frame)
      stop?.()
      if (reading && el.isConnected && drafts?.preference<string | null>(activeMemo, null) === memo.id) {
        rememberPosition(el, drafts, slot)
      }
    }
  }, [editing])

  useEffect(() => {
    if (!editing || !drafts) return
    const card = editingCard.current
    const field = editArea.current
    let timer: ReturnType<typeof setTimeout>
    const store = () => {
      clearTimeout(timer)
      if (field && field.isConnected && drafts.preference<string | null>(activeMemo, null) === memo.id) {
        rememberPosition(field, drafts, slot)
      }
    }
    const schedule = (event: Event) => {
      if (!field || (event.target !== field && event.target !== markdownScroller(field))) return
      clearTimeout(timer)
      timer = setTimeout(store, 230)
    }
    const events = ['input', 'select', 'selectionchange', 'scroll']
    for (const name of events) card?.addEventListener(name, schedule, true)
    window.addEventListener('pagehide', store)
    document.addEventListener('visibilitychange', store)
    if (field) timer = setTimeout(store, 230)
    return () => {
      clearTimeout(timer)
      for (const name of events) card?.removeEventListener(name, schedule, true)
      window.removeEventListener('pagehide', store)
      document.removeEventListener('visibilitychange', store)
      if (!card?.isConnected) closeActiveMemo(drafts, memo.id)
    }
  }, [editing, drafts, slot, memo.id])

  useEffect(() => {
    if (!drafts || !editing || !changed.current) return
    if (composingText || busyImage || exit || compare || tableTool.dialog || editor.conflict || readOnly ||
        drafts.preference<boolean>(autoSaveMemo, true) === false) {
      drafts.cancel(slot)
      return
    }
    scheduleMemoSave(drafts, memo.id, mode, draft, memo.content, onEdit, next => {
      if (editingCard.current) {
        editor.acknowledge(next)
        setSaved({ text: draft, content: next, automatic: true })
      }
      notes?.save(true)
    })
  }, [editing, drafts, slot, memo.id, mode, draft, memo.content, composingText, busyImage,
    exit, compare, tableTool.dialog, editor.conflict, readOnly, onEdit, notes, editor.acknowledge])
  const beginComposition = () => {
    setComposingText(true)
    editor.onCompositionStart()
  }
  const endComposition = () => {
    setComposingText(false)
    editor.onCompositionEnd()
  }

  const finish = (discard = false) => {
    onTabEdit?.(memo.id, false)
    drafts?.cancel(slot)
    closeActiveMemo(drafts, memo.id)
    const field = editArea.current
    if (field) {
      if (reading) anchor.current = readingAnchor(field)
      if (!discard) rememberPosition(field, drafts, slot)
    }
    if (discard && !drafts?.get(slot)?.submitted) editor.reset()
    if (discard) void drafts?.savePreference('kept:' + slot, null)
    setExit(false)
    setComposingText(false)
    setWriting(false)
    setEditing(false)
  }
  const keepDraft = () => {
    if (drafts) {
      void drafts.savePreference('kept:' + slot, true)
      drafts.flushBackups()
    }
    finish()
  }

  const cancel = () => {
    if (busyImage) return
    if (draft !== memo.content && !(saved?.text === draft && saved.content === memo.content) && !drafts?.get(slot)?.submitted) {
      drafts?.cancel(slot)
      setExit(true)
    } else finish()
  }

  const commit = (stay = false, confirmed = false) => {
    const next = trimMemo(draft)
    if (!next || busyImage || composingText) return
    if (editor.conflict && !confirmed) { setCompare(stay ? 'stay' : 'close'); return }
    void drafts?.savePreference('kept:' + slot, null)
    setCompare(undefined)
    if (next !== memo.content) {
      if (onEdit(memo.id, next, mode) === false) return
      drafts?.submitted(slot, memo.id, next)
    } else if (!drafts?.get(slot)?.submitted) drafts?.abandon(slot)
    notes?.save()
    if (stay) {
      editor.acknowledge(next)
      setSaved({ text: draft, content: next, automatic: false })
      if (editArea.current) rememberPosition(editArea.current, drafts, slot)
    } else finish()
  }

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
      const next = lines.join('\n')
      if (next.length > 0) onEdit(memo.id, next, mode)
    },
    [memo.content, memo.id, onEdit, mode],
  )

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (composing(event) || suggestions.handleKey(event)) return
    if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
      event.preventDefault()
      commit()
    } else handleEditorKey(event, setDraft, tools, { drafts })
  }

  if (editing) {
    const header = { outline, busy: busyImage, writing, toggleWriting: () => setWriting(!writing), history: drafts && {
      id: memo.id, drafts, value: draft, restore: (next: string) => {
        if (!outline) return commitDraft(next, next.length)
        insertion.current = { before: draft, after: next }
        setDraft(next)
      },
    } }
    return (
      <article className="fl-memo" ref={editingCard} data-memo-id={memo.id} data-writing={writing}
        onFocusCapture={markActive}
        onBlurCapture={event => {
          // A second pane can become active before the delayed caret update runs.
          if (reading && editArea.current && !event.currentTarget.contains(event.relatedTarget)) {
            rememberPosition(editArea.current, drafts, slot)
          }
        }}
        onKeyDownCapture={e => {
          if (e.nativeEvent.isComposing || e.keyCode === 229 || (e.target as Element).closest('dialog')) return
          if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 's') {
            e.preventDefault()
            e.stopPropagation()
            if (!e.repeat) commit(true)
          }
        }}
        onKeyDown={e => {
          if ((e.target as Element).closest('dialog') || e.key !== 'Escape' || e.defaultPrevented || e.nativeEvent.isComposing || e.keyCode === 229) return
          e.preventDefault()
          if (writing) setWriting(false)
          else cancel()
        }}>
        {exit && <ExitDraft close={() => setExit(false)} discard={() => finish(true)} automatic={saved?.automatic}
          keep={drafts ? keepDraft : undefined} />}
        {compare && <CompareDraft initial={memo.content} value={draft} mode={mode}
          close={() => setCompare(undefined)} overwrite={() => commit(compare === 'stay', true)}
          reset={() => { setCompare(undefined); finish(true) }} />}
        <div className="fl-memo-edit">
          <ImageOptions picker={images}>
          {outline ? <>
            <EditorMode {...header} />
            <OutlineEditor slot={slot} value={draft} change={setDraft} drafts={drafts} insertion={insertion}
              folded={folded} changeFolds={changeFolds}
              onOpen={onOpen} onLinkClick={onLinkClick} images={images} readImage={readImage}
              tags={knownTags} memos={recentMemos} writing={writing} submit={() => commit()}
              beginComposition={beginComposition} endComposition={endComposition} />
          </> :
            <MarkdownEditor header={header} field={editArea} value={draft} tools={tools} commit={commitDraft} dropImage={images.drop}
              drafts={drafts} memos={recentMemos} memoId={memo.id} suggestions={suggestions.menu} openTable={tableTool.openTable} pickImage={images.available && !busyImage ? () => images.pick() : undefined} editTable={tableTool.editCell}
              readImage={readImage} onMemoOpen={onOpen} onLinkClick={onLinkClick} onTagClick={onTagClick}>
              <textarea
                ref={editArea}
                rows={1}
                value={draft}
                onCompositionStart={beginComposition}
                onCompositionEnd={endComposition}
                onChange={(event) => {
                  setDraft(event.target.value)
                  suggestions.sync()
                }}
                onSelect={suggestions.sync}
                onClick={suggestions.sync}
                onBlur={suggestions.close}
                onKeyDown={handleKeyDown}
                onPaste={(e) => images.paste(e)}
                aria-label="编辑 MEMO"
              />
            </MarkdownEditor>}
          </ImageOptions>
          {editor.conflict && <div className="fl-notice" role="alert">这条笔记已有更新。<button className="fl-button" type="button" onClick={() => setCompare('close')}>对比版本</button></div>}
          {images.input}
          <div className="fl-memo-edit-bar" onMouseDown={(e) => {
            if ((e.target as Element).closest('button')) e.preventDefault()
          }}>
            {!outline && <FormatToolsBar drafts={drafts} field={editArea}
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
                    onClick={() => images.pick()}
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
            />}
            <SaveFeedback status={editor.status} drafts={drafts} slot={slot}
              saved={saved?.text === draft && saved.content === memo.content && (saved.automatic ? 'auto' : true)} />
            <span className="fl-edit-count" aria-hidden="true">
              {count} 字{count >= 400 ? ' · 约 ' + minutesForCount(count) + ' 分钟' : ''}
            </span>
            <span className="fl-memo-edit-actions">
              {imageError ? (
                <span className="fl-attach-error" role="alert">
                  {imageError}
                </span>
              ) : null}
              <button
                type="button"
                className="fl-button fl-button-ghost"
                title="退出编辑，仅可放弃上次保存后的改动"
                disabled={busyImage}
                onClick={cancel}
              >
                取消
              </button>
              <button type="button" className="fl-button fl-button-primary" title="保存并退出 (Ctrl/Cmd+Enter)，保存并继续 (Ctrl/Cmd+S)" onClick={() => commit()} disabled={!draft.trim() || busyImage}>
                保存
              </button>
            </span>
          </div>
        </div>
        {tableTool.dialog !== null ? (
          <TableEditor
            readImage={readImage} draft={tableTool.dialog.draft}
            cell={tableTool.dialog.cell}
            replacing={tableTool.dialog.range !== null}
            onApply={tableTool.applyTable}
            onClose={tableTool.closeTable}
          />
        ) : null}
      </article>
    )
  }

  const pending = reference ? drafts?.get(slot) : undefined
  const preview = pending && !pending.submitted && pending.value !== memo.content ? pending.value : undefined
  const content = preview ?? memo.content
  const task = readOnly || preview !== undefined ? undefined : toggleTask
  return (
    <article className="fl-memo" data-memo-id={memo.id} ref={menuWrap}>
      {!readOnly && <button
        type="button"
        className="fl-more"
        ref={more}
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
      </button>}

      {!readOnly && menuOpen ? (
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
          <button type="button" role="menuitem" className="fl-memo-menu-item" onClick={() => startExport('png')}>
            <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.3" aria-hidden="true">
              <rect x="2" y="2" width="12" height="12" rx="2" /><circle cx="6" cy="6" r="1.2" />
              <path d="m2.5 12 3-3 2 2 3.5-4 3 3" />
            </svg>
            分享长图
          </button>
          <button type="button" role="menuitem" className="fl-memo-menu-item" onClick={() => startExport('pdf')}>
            <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.3" aria-hidden="true">
              <path d="M9 1.5H4a1 1 0 0 0-1 1v11a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1v-8zM9 1.5V6h4M5.5 9h5m-5 2.5h4" />
            </svg>
            导出 PDF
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
            {confirmingDelete ? (recyclable ? '确认移入回收站？' : '确认删除？') : '删除'}
          </button>
          <div className="fl-memo-menu-foot">
            <div>字数统计：{outlineText(memo.content).length}</div>
            <div>编辑于 {dayOf(memo.updatedAt)}</div>
          </div>
        </div>
      ) : null}

      {exportFailed && <div className="fl-notice" role="alert">导出工具加载失败，请检查网络后重试。</div>}
      {exportType && (exportView ?
        <exportView.MemoExport memo={memo} outline={outline} readImage={readImage} type={exportType}
          close={() => { setExportType(undefined); more.current?.focus({ preventScroll: true }) }} /> :
        <div role="status" className="fl-draft-status">正在加载导出工具…</div>)}
      <div className="fl-memo-head">
        <ModeIcon outline={outline} />
        {/* The full stamp sits on the card itself, the way flomo shows it. With
            no day headings above the feed, the date has to live on each note. */}
        <span className="fl-memo-stamp">
          {dayOf(memo.createdAt)} {clockOf(memo.createdAt)}
        </span>
        {memo.pinned ? <span className="fl-memo-pin">已置顶</span> : null}
        {memo.updatedAt !== memo.createdAt ? (
          <span className="fl-memo-edited">已编辑</span>
        ) : null}
        {!reading && needsOutline(chapters) ? (
          <button type="button" className="fl-memo-chapters" onClick={() => onOpen(memo.id)}
            title="按章节阅读：目录在侧，读到哪一节高亮到哪一节">
            {chapters.length} 个章节 · 约 {readingMinutes(memo.content)} 分钟
          </button>
        ) : null}
      </div>

      <div ref={body} className="fl-memo-body" onClick={(event) => {
        const target = event.target as Element
        if (readOnly || target.closest('button, input, a, img, dialog, [role=button], .fl-code-head, .fl-embed')) return
        if (outline || drafts?.preference<boolean>('direct-edit', true) === false) {
          if (event.detail >= 3) beginEdit()
          return
        }
        if (event.detail !== 1 || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey ||
          window.getSelection()?.isCollapsed === false) return
        const block = target.closest<HTMLElement>('[data-source-line]')
        if (!block) return
        const rows = liveRows(content)
        const cell = target.closest<HTMLTableCellElement>('th, td')
        const caret = cell ? rows.find(row => row.line === Number(block.dataset.sourceLine))?.start :
          cardCaret(block, rows, event.clientX, event.clientY)
        if (caret === undefined) return
        pendingEdit.current = { content, caret, cell: cell ? [(cell.parentElement as HTMLTableRowElement).rowIndex, cell.cellIndex] : undefined }
        beginEdit()
      }}>
        {outline
          ? <OutlineReader compactCode content={content} folded={folded} changeFolds={changeFolds}
              onTagClick={onTagClick} onLinkClick={onLinkClick} onMemoOpen={onOpen} onTaskToggle={task} readImage={readImage} />
          : <WikiContext.Provider value={{ memos: recentMemos, memoId: memo.id, open: onLinkClick }}>
              <MarkdownBody compactCode sourcePositions content={content} onTagClick={onTagClick} onLinkClick={onLinkClick}
                onMemoOpen={onOpen} onTaskToggle={task} readImage={readImage} />
            </WikiContext.Provider>}
      </div>

      {memo.images !== undefined && memo.images.length > 0 ? (
        <ImageZoom><div className="fl-memo-images">
          {memo.images.map((ref, i) =>
            readImage !== undefined ? (
              <AttachedImage key={i + ref} mediaRef={ref} readImage={readImage} />
            ) : (
              <span key={i + ref} className="fl-memo-image fl-memo-image-loading" />
            ),
          )}
        </div></ImageZoom>
      ) : null}
    </article>
  )
})
