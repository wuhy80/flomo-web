/**
 * The capture box — the single most-used control in flomo, so it gets the most
 * care: it auto-grows, submits on Cmd/Ctrl+Enter from the round button or the
 * keyboard, completes `#tags` from what the user has already written (the
 * toolbar's `#` opens the same menu), and its toolbar writes the Markdown the
 * renderer understands — heading, the two lists, task boxes, a table — as
 * line-level toggles rather than modal dialogs. Enter on a list line hands the
 * marker to the next line, so `*`, `1.` and task boxes are typed once. A
 * picked or pasted image uploads at once and lands where the caret is, as the
 * `![图片](ref)` the body renders inline. No draft is lost to a stray click.
 *
 * @module @flomo/ui/Composer
 */

import type * as React from 'react'
import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'

import { FormatToolsBar } from './FormatTools.tsx'
import { EditorMode } from './EditorMode.tsx'
import { MarkdownEditor } from './MarkdownEditor.tsx'
import { lastPosition, rememberPosition } from './editor-position.ts'
import { markdownScroller } from './MarkdownLive.tsx'
import { CompareDraft, NoteActionsContext } from './EditorSafety.tsx'
import { readingMinutes } from './outline.ts'
import { DiaryTools } from './DiaryTools.tsx'
import type { DiaryNavigation } from './DiaryTools.tsx'
import { appendToDay } from './diary-review.ts'
import { OutlineEditor } from './OutlineEditor.tsx'
import { createFormatTools, trimMemo } from './format-tools.ts'
import { applyTextareaEdit, composing, handleEditorKey } from './textarea-edit.ts'
import { useEditorSuggestions } from './EditorSuggestions.tsx'
import { useEditorDraft } from './useEditorDraft.ts'
import { SAVED_DRAFT_LIMIT, type EditorDrafts, type EditorModeName } from './editor-drafts.ts'
import { useEditorImages } from './useEditorImages.tsx'
import { ImageOptions } from './ImageSize.tsx'
import { TableEditor, useTableTool } from './TableEditor.tsx'

import { outlineText, type Memo, type TagStat } from '@flomo/core'

export interface ComposerProps {
  historyId?: string
  navigation?: DiaryNavigation
  onOpen?: (id: string) => void
  onLinkClick?: (name: string) => void
  drafts?: EditorDrafts
  draftSlot?: string
  onOpenDrafts?: () => void
  savedMode?: EditorModeName
  autosave?: (text: string, mode: EditorModeName, base: string) => void
  saveStatus?: string
  /** Called with the trimmed body on commit; images live in the body itself. */
  onSubmit: (content: string, mode: EditorModeName) => void
  /** Uploads one image and resolves to its media ref. */
  onAddImage: (bytes: Uint8Array, mime: string) => Promise<string>
  readImage?: (ref: string) => Promise<{ bytes: Uint8Array; mime: string }>
  /** Tags already in the corpus, for completion. */
  knownTags?: readonly TagStat[]
  /** Disables submission while a save is in flight, when desired. */
  disabled?: boolean
  placeholder?: string
  /** Last saved version, used when restoring a draft or checking for conflicts. */
  initialValue?: string
  /** A preset injected after mount (批注 references). Applied when it changes. */
  preset?: string
  /** Recent memos for the @ quick-quote menu. */
  recentMemos?: readonly Memo[]
  /** Focus the box on mount. */
  autoFocus?: boolean
  /**
   * Change this number to pull focus into the box from elsewhere.
   *
   * An imperative focus has to arrive as a value the component can observe,
   * because the textarea's ref belongs to this component and a parent cannot
   * reach it — and a callback ref would run on every render rather than when the
   * user actually asked for focus.
   */
  focusToken?: number
  /**
   * The diary editor: a tall writing surface whose field is 70% of the viewport
   * tall, for writing a whole day's entry rather than a quick memo.
   */
  tall?: boolean
  /**
   * Keep the text after a submit instead of clearing the field. The diary uses
   * the composer as the editor of a saved memo, so what was just written stays
   * on screen; the capture box clears as usual.
   */
  keepValueOnSubmit?: boolean
}

/**
 * The memo input.
 * @param props - submission handler, known tags and presentation flags.
 * @returns the composer element.
 */
export function Composer({
  historyId,
  navigation,
  onOpen,
  onLinkClick,
  drafts,
  draftSlot = 'capture',
  onOpenDrafts,
  savedMode,
  autosave,
  saveStatus,
  onSubmit,
  onAddImage,
  readImage,
  knownTags = [],
  disabled = false,
  placeholder = '有什么值得记录的？',
  initialValue,
  preset,
  recentMemos = [],
  autoFocus = true,
  focusToken,
  tall = false,
  keepValueOnSubmit = false,
}: ComposerProps): React.ReactElement {
  const [choice, setChoice] = useState<EditorModeName>(() =>
    drafts?.get(draftSlot)?.editorMode ?? (drafts?.outlineMode(draftSlot) ? 'outline' : 'markdown'))
  const mode = savedMode ?? choice
  const outline = mode === 'outline'
  const saveDraft = useMemo(() => autosave
    ? (text: string, base: string) => autosave(text, mode, base) : undefined, [autosave, mode])
  const draft = useEditorDraft(drafts, draftSlot, initialValue ?? '', saveDraft, mode)
  const { value, setValue, sent } = draft
  const [writing, setWriting] = useState(false)
  const notes = useContext(NoteActionsContext)
  const [compare, setCompare] = useState(false)
  const composer = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const root = composer.current?.closest<HTMLElement>('.fl-root')
    if (!writing || !root) return
    root.dataset.composingFull = 'true'
    return () => { delete root.dataset.composingFull }
  }, [writing])
  const [storing, setStoring] = useState(false)
  const [stored, setStored] = useState<boolean>()
  useEffect(() => { if (value) setStored(undefined) }, [value])
  const day = draftSlot.slice(6)
  const choose = !savedMode && !value && !draft.conflict ? (next: EditorModeName) => {
    setChoice(next)
    suggestions.close()
    if (!tall) void drafts?.rememberMode(draftSlot, next === 'outline')
    requestAnimationFrame(() => textarea.current?.focus())
  } : undefined
  const textarea = useRef<HTMLTextAreaElement>(null)
  const diaryInsertion = useRef<{ before: string; after: string } | null>(null)

  const commitValue = useCallback(
    (next: string, caret: number, selectionEnd?: number) => {
      const field = textarea.current
      if (!field) return
      applyTextareaEdit(field, { value: next, caret, selectionEnd }, setValue)
    },
    [setValue],
  )
  const images = useEditorImages(onAddImage, textarea, commitValue, drafts)
  const { busy: busyImage, error: imageError } = images
  const applyDiaryEdit = (next: string) => {
    if (next === value) return
    if (outline) {
      diaryInsertion.current = { before: value, after: next }
      setValue(next)
    } else {
      // Route a whole import through a single native text edit for Ctrl/Cmd+Z.
      commitValue(next, next.length)
    }
  }
  const tools = useMemo(() => createFormatTools(() => textarea.current, commitValue), [commitValue])
  const tableTool = useTableTool(() => textarea.current, commitValue)
  const suggestions = useEditorSuggestions(textarea, commitValue, knownTags, recentMemos, {
    drafts, memoId: historyId, createWiki: notes ? topic => notes.create('# ' + topic) : undefined, table: tableTool.openTable, image: busyImage ? undefined : () => images.pick(),
  })

  // A shared link or annotation appends once to a recovered draft.
  const lastPreset = useRef<string>()
  useEffect(() => {
    if (preset && preset !== lastPreset.current) {
      const base = value
      const next = base + (base && !/\s$/.test(base) ? ' ' : '') + preset
      applyDiaryEdit(next)
    }
    lastPreset.current = preset
  }, [preset, value, outline])
  useEffect(() => {
    const field = textarea.current
    if (!field) return
    if (autoFocus) field.focus()
    if (!tall || !drafts || navigation?.target) return
    const saved = lastPosition(drafts, draftSlot, field.value)
    if (saved) {
      field.setSelectionRange(saved.caret, saved.caret)
      markdownScroller(field).scrollTop = saved.scroll
    }
  }, [autoFocus, outline, tall, drafts, draftSlot])

  useEffect(() => {
    // Runs on mount and again whenever the token changes, so a host can both ask
    // for focus later and leave the prop off entirely to opt out.
    if (focusToken === undefined) return
    textarea.current?.focus()
  }, [focusToken])

  const submit = useCallback(async (confirmed = false) => {
    const text = trimMemo(value)
    if (text.length === 0 || disabled || busyImage || storing) return
    if (draft.conflict && !confirmed) { setCompare(true); return }
    setCompare(false)
    onSubmit(text, mode)
    images.clearError()
    suggestions.close()
    if (keepValueOnSubmit) {
      // The text *is* the saved document: leave it in place and just keep the
      // caret where it is for the next sentence.
      requestAnimationFrame(() => textarea.current?.focus())
      return
    }
    sent()
    // Re-focus after React commits the cleared value, so the caret never jumps.
    requestAnimationFrame(() => textarea.current?.focus())
  }, [value, mode, disabled, busyImage, storing, onSubmit, keepValueOnSubmit, sent, suggestions.close, draft.conflict])

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (composing(event) || suggestions.handleKey(event)) return
    if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
      event.preventDefault()
      void submit()
      return
    }
    handleEditorKey(event, setValue, tools, { drafts })
  }
  const canSend = value.trim().length > 0 && !disabled && !busyImage && !storing
  const draftsFull = onOpenDrafts && drafts?.savedDrafts().length === SAVED_DRAFT_LIMIT
  const status = draftsFull && canSend ? '存为草稿将删除最早一条' : draft.status || saveStatus
  const saveForLater = async () => {
    if (!drafts || !canSend) return
    setStoring(true)
    const ok = await drafts.saveCapture(draftSlot)
    setStoring(false)
    setStored(ok)
    if (ok) {
      sent()
      suggestions.close()
      images.clearError()
      requestAnimationFrame(() => textarea.current?.focus())
    }
  }
  const count = useMemo(() => (outline ? outlineText(value) : value).replace(/\s+/g, '').length, [outline, value])
  const header = { outline, choose, busy: busyImage, writing, toggleWriting: () => setWriting(!writing),
    history: historyId && drafts ? { id: historyId, drafts, value, day, restore: applyDiaryEdit } : undefined,
    diary: tall ? { drafts, slot: draftSlot, value, setValue: applyDiaryEdit } : undefined }

  return (
    <div ref={composer} className={tall ? 'fl-composer fl-composer-tall' : 'fl-composer'} data-writing={writing}
      onKeyDownCapture={e => {
        if (!tall || e.nativeEvent.isComposing || e.keyCode === 229 || (e.target as Element).closest('dialog')) return
        if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 's') {
          e.preventDefault()
          e.stopPropagation()
          if (!e.repeat) void submit()
        }
      }}
      onKeyDown={(e) => {
        if (writing && e.key === 'Escape' && !e.nativeEvent.isComposing && !e.defaultPrevented) setWriting(false)
      }}>
      {tall && navigation && !writing && <DiaryTools day={day} text={value} memos={recentMemos} drafts={drafts}
        navigation={navigation} busy={busyImage} apply={applyDiaryEdit} append={(extra) => {
          const text = appendToDay({ day, text: value }, extra)
          if (text === null) return false
          applyDiaryEdit(text)
          return true
        }} />}
      <ImageOptions picker={images}>
      {outline ? <>
        <EditorMode {...header} />
        <OutlineEditor slot={draftSlot} value={value} change={setValue} drafts={drafts}
          insertion={diaryInsertion} images={images} readImage={readImage}
          navigation={navigation} onOpen={onOpen} onLinkClick={onLinkClick} writing={writing}
          tags={knownTags} memos={recentMemos} submit={() => void submit()}
          beginComposition={draft.onCompositionStart} endComposition={draft.onCompositionEnd} />
      </> :
        <MarkdownEditor header={header} field={textarea} value={value} tools={tools} commit={commitValue} dropImage={images.drop}
          drafts={drafts} suggestions={suggestions.menu} openTable={tableTool.openTable} pickImage={images.available && !busyImage ? () => images.pick() : undefined} editTable={tableTool.editCell}
          navigation={navigation} memos={recentMemos} readImage={readImage} onMemoOpen={onOpen} onLinkClick={onLinkClick}>
          <textarea
            ref={textarea}
            value={value}
            onChange={(event) => {
              setValue(event.target.value)
              suggestions.sync()
            }}
            onKeyDown={handleKeyDown}
            onCompositionStart={draft.onCompositionStart}
            onCompositionEnd={draft.onCompositionEnd}
            onClick={suggestions.sync}
            onSelect={suggestions.sync}
            onBlur={(e) => {
              suggestions.close()
              if (!tall || !drafts) return
              rememberPosition(e.currentTarget, drafts, draftSlot)
            }}
            onPaste={(e) => images.paste(e)}
            placeholder={placeholder}
            aria-label="记录一条 MEMO"
            spellCheck={false}
          />
        </MarkdownEditor>}
      </ImageOptions>
      {compare && <CompareDraft initial={initialValue ?? ''} value={value} mode={mode} close={() => setCompare(false)}
        reset={() => { setCompare(false); draft.reset() }} overwrite={() => void submit(true)} />}
      {draft.conflict && (
        <div className="fl-notice" role="alert">
          已保存的日记有更新，已暂停自动同步。
          <button className="fl-button" type="button" onClick={() => setCompare(true)}>对比版本</button>
          <button className="fl-button" type="button" onClick={draft.reset}>放弃草稿并加载已保存版本</button>
        </div>
      )}
      {draft.emptied && !draft.conflict && (
        <div className="fl-notice" role="status">
          正文已清空，已暂停自动同步。
          <button className="fl-button" type="button" onClick={draft.reset}>恢复已保存内容</button>
        </div>
      )}
      {images.input}

      <div className="fl-composer-bar" onMouseDown={(e) => {
        // Keep a completion menu from closing on blur and moving the button before mouseup.
        if ((e.target as Element).closest('button')) e.preventDefault()
      }}>
        {!outline && <FormatToolsBar drafts={drafts} field={textarea}
          tools={tools}
          table={{ onClick: tableTool.openTable }}
          imageSlot={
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
          }
        />}
        <div className="fl-composer-side">
          {stored === true && !value && <button type="button" className="fl-draft-link" onClick={onOpenDrafts}>
            已存为草稿 · 查看
          </button>}
          {stored === false && value && <span role="alert" className="fl-attach-error">未能存为草稿，输入已保留</span>}
          {status && stored !== false && (
            <span className="fl-draft-status" role="status">{status}</span>
          )}
          {imageError ? (
            <span className="fl-attach-error" role="alert">
              {imageError}
            </span>
          ) : null}
          {value.length > 0 ? (
            <span className="fl-composer-count" aria-hidden="true">
              {count} 字{count >= 400 ? ' · 约 ' + readingMinutes(outline ? outlineText(value) : value) + ' 分钟' : ''}
            </span>
          ) : null}
          {drafts && onOpenDrafts && <button type="button" className="fl-button fl-save-draft"
            disabled={!canSend} onClick={() => void saveForLater()}
            title={`加密保存在此浏览器，保留最近 ${SAVED_DRAFT_LIMIT} 条草稿`}>
            {storing ? '保存中…' : '存为草稿'}
          </button>}
          <button
            type="button"
            className="fl-send"
            onClick={() => void submit()}
            disabled={!canSend}
            title={canSend ? (tall ? '保存日记（Ctrl/Cmd + Enter）' : '发送（Ctrl/Cmd + Enter）') : '先写点什么'}
            aria-label={tall ? '保存日记' : '发送'}
          >
            <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
              <path
                d="M8 13V3M3.5 7.5 8 3l4.5 4.5"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>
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
    </div>
  )
}
