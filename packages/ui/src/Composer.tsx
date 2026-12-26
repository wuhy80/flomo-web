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
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ChangeEvent, ClipboardEvent, KeyboardEvent } from 'react'

import { FormatToolsBar } from './FormatTools.tsx'
import { EditorMode } from './EditorMode.tsx'
import { DiaryTools } from './DiaryTools.tsx'
import type { DiaryNavigation } from './DiaryTools.tsx'
import { appendToDay } from './diary-review.ts'
import { OutlineEditor } from './OutlineEditor.tsx'
import { createFormatTools, trimMemo } from './format-tools.ts'
import { applyTextareaEdit, composing, handleEditorKey } from './textarea-edit.ts'
import { useEditorSuggestions } from './EditorSuggestions.tsx'
import { useEditorDraft } from './useEditorDraft.ts'
import type { EditorDrafts } from './editor-drafts.ts'
import { fileFromImageUrl, prepareImage, readClipboardImages } from './image-attach.ts'
import type { PreparedImage } from './image-attach.ts'
import { TableEditor, useTableTool } from './TableEditor.tsx'

import type { Memo, TagStat } from '@flomo/core'

/** Largest height the textarea grows to before it starts scrolling. */
const MAX_HEIGHT = 320

export interface ComposerProps {
  navigation?: DiaryNavigation
  onOpen?: (id: string) => void
  onLinkClick?: (name: string) => void
  drafts?: EditorDrafts
  draftSlot?: string
  autosave?: (text: string, base: string) => void
  saveStatus?: string
  /** Called with the trimmed body on commit; images live in the body itself. */
  onSubmit: (content: string) => void
  /** Uploads one image and resolves to its media ref. */
  onAddImage: (bytes: Uint8Array, mime: string) => Promise<string>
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
  navigation,
  onOpen,
  onLinkClick,
  drafts,
  draftSlot = 'capture',
  autosave,
  saveStatus,
  onSubmit,
  onAddImage,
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
  const draft = useEditorDraft(drafts, draftSlot, initialValue ?? '', autosave)
  const { value, setValue, sent } = draft
  const [outline, setOutline] = useState(() => !!navigation?.target || (tall && drafts?.preference<boolean>('outline-mode', false) === true))
  const [writing, setWriting] = useState(false)
  const day = draftSlot.slice(6)
  useEffect(() => {
    if (navigation?.target) setOutline(true)
  }, [navigation?.target])
  const switchMode = (enabled: boolean) => {
    setOutline(enabled)
    suggestions.close()
    if (tall) void drafts?.savePreference('outline-mode', enabled || null)
  }
  const [busyImage, setBusyImage] = useState(false)
  const [imageError, setImageError] = useState<string | null>(null)
  const textarea = useRef<HTMLTextAreaElement>(null)
  const diaryInsertion = useRef<{ before: string; after: string } | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)

  const commitValue = useCallback(
    (next: string, caret: number, selectionEnd?: number) => {
      const field = textarea.current
      if (!field) return
      applyTextareaEdit(field, { value: next, caret, selectionEnd }, setValue)
    },
    [setValue],
  )
  const suggestions = useEditorSuggestions(textarea, commitValue, knownTags, recentMemos)
  const applyDiaryEdit = (next: string, opensOutline = false) => {
    if (next === value) return
    if (outline || opensOutline) {
      diaryInsertion.current = { before: value, after: next }
      setValue(next)
    } else {
      // Route a whole import through a single native text edit for Ctrl/Cmd+Z.
      commitValue(next, next.length)
    }
  }
  const tools = useMemo(() => createFormatTools(() => textarea.current, commitValue), [commitValue])
  const tableTool = useTableTool(() => textarea.current, commitValue)
  const resize = useCallback(() => {
    const el = textarea.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, MAX_HEIGHT)}px`
  }, [])

  useEffect(resize, [value, resize, outline])

  // A shared link or annotation appends once to a recovered draft.
  const lastPreset = useRef<string>()
  useEffect(() => {
    if (preset && preset !== lastPreset.current) {
      if (outline) { setOutline(false); return }
      const base = textarea.current?.value ?? ''
      const next = base + (base && !/\s$/.test(base) ? ' ' : '') + preset
      commitValue(next, next.length)
    }
    lastPreset.current = preset
  }, [preset, commitValue, outline])
  useEffect(() => {
    const field = textarea.current
    if (!field) return
    if (autoFocus) field.focus()
    if (!tall || !drafts) return
    const saved = drafts.preference<{ caret: number; scroll: number; context: string } | null>('markdown:' + draftSlot, null)
    if (saved && field.value.slice(Math.max(0, saved.caret - 12), saved.caret + 12) === saved.context) {
      field.setSelectionRange(saved.caret, saved.caret)
      field.scrollTop = saved.scroll
    }
  }, [autoFocus, outline, tall, drafts, draftSlot])

  useEffect(() => {
    // Runs on mount and again whenever the token changes, so a host can both ask
    // for focus later and leave the prop off entirely to opt out.
    if (focusToken === undefined) return
    textarea.current?.focus()
  }, [focusToken])

  const submit = useCallback(async () => {
    const text = trimMemo(value)
    if (text.length === 0 || disabled) return
    onSubmit(text)
    setImageError(null)
    if (keepValueOnSubmit) {
      // The text *is* the saved document: leave it in place and just keep the
      // caret where it is for the next sentence.
      requestAnimationFrame(() => {
        textarea.current?.focus()
        resize()
      })
      return
    }
    sent()
    suggestions.close()
    // Re-focus after React commits the cleared value, so the caret never jumps.
    requestAnimationFrame(() => {
      textarea.current?.focus()
      resize()
    })
  }, [value, disabled, onSubmit, resize, keepValueOnSubmit, sent, suggestions.close])

  /**
   * Validate, upload and inline every picked or pasted image.
   *
   * Each upload resolves to a media ref, and the `![图片](ref)` run lands at
   * the caret as it stands when the upload finishes — read from the live field
   * rather than a snapshot, so text typed while the bytes were in flight
   * survives. A selection under the caret is replaced, as any insert would.
   */
  const attachFiles = useCallback(
    async (files: Iterable<File>): Promise<void> => {
      const prepared: PreparedImage[] = []
      let refusal: string | null = null
      for (const file of files) {
        const result = await prepareImage(file)
        if (typeof result === 'string') refusal = result
        else prepared.push(result)
      }
      if (refusal !== null) setImageError(refusal)
      else setImageError(null)
      if (prepared.length === 0) return
      setBusyImage(true)
      try {
        const refs: string[] = []
        for (const image of prepared) {
          refs.push(await onAddImage(image.bytes, image.mime))
        }
        const el = textarea.current
        if (el === null) return
        const start = el.selectionStart ?? el.value.length
        const end = el.selectionEnd ?? start
        const snippet = refs.map((ref) => `![图片](${ref})`).join('\n')
        const base = el.value
        commitValue(base.slice(0, start) + snippet + base.slice(end), start + snippet.length)
      } catch (error) {
        setImageError(error instanceof Error ? error.message : '图片上传失败，请重试。')
      } finally {
        setBusyImage(false)
      }
    },
    [onAddImage, commitValue],
  )

  /**
   * Inline remote images that could not be fetched as markdown links.
   *
   * Only reached when the source refuses a CORS-free fetch; losing the picture
   * entirely would be worse than a link that may go stale.
   * @param urls - the remote image URLs.
   */
  const insertLinks = useCallback(
    (urls: readonly string[]): void => {
      const el = textarea.current
      if (el === null) return
      const start = el.selectionStart ?? el.value.length
      const end = el.selectionEnd ?? start
      const snippet = urls.map((url) => `![图片](${url})`).join('\n')
      const base = el.value
      commitValue(base.slice(0, start) + snippet + base.slice(end), start + snippet.length)
    },
    [commitValue],
  )

  /**
   * Take whatever an image paste carries and turn it into attachments.
   *
   * A paste can arrive as files, as a `data:` URL inside copied HTML, or as a
   * remote URL. Files upload directly; the URL shapes are fetched and uploaded
   * too, so the note keeps working when the source page goes away. Only a remote
   * image that refuses to be fetched degrades to a plain markdown link.
   * @param event - the paste event.
   */
  const onPaste = useCallback(
    (event: ClipboardEvent<HTMLTextAreaElement>): void => {
      const pasted = readClipboardImages(event.clipboardData)
      if (pasted.length === 0) return
      // The paste must not also drop the image's filename into the text.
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
          insertLinks(links)
          // The picture could not be fetched, so it went in as a link. Say so:
          // otherwise a site that blocks hotlinking looks like a broken paste.
          setImageError(
            '这张图来自别的网站，浏览器不允许直接抓取（CORS），已按远程链接插入；' +
              '如果显示不出来，请截图或先「图片另存为」再上传。',
          )
        }
      })()
    },
    [attachFiles, insertLinks],
  )

  const onPickFiles = useCallback(
    (event: ChangeEvent<HTMLInputElement>): void => {
      void attachFiles(event.target.files ?? [])
      // Cleared so picking the same file twice still fires a change event.
      event.target.value = ''
    },
    [attachFiles],
  )

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (composing(event) || suggestions.handleKey(event)) return
    if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
      event.preventDefault()
      void submit()
      return
    }
    handleEditorKey(event, setValue, tools)
  }
  const canSend = value.trim().length > 0 && !disabled

  return (
    <div className={tall ? 'fl-composer fl-composer-tall' : 'fl-composer'} data-writing={writing}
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
      <EditorMode outline={outline} change={switchMode} busy={busyImage} writing={writing}
        toggleWriting={() => setWriting(!writing)}
        diary={tall ? { drafts, slot: draftSlot, value, setValue: (next) => applyDiaryEdit(next, true) } : undefined} />
      {outline ? <OutlineEditor slot={draftSlot} value={value} change={setValue} drafts={drafts}
        insertion={diaryInsertion}
        navigation={navigation} onOpen={onOpen} onLinkClick={onLinkClick} writing={writing}
        tags={knownTags} memos={recentMemos} submit={() => void submit()}
        beginComposition={draft.onCompositionStart} endComposition={draft.onCompositionEnd} /> : <textarea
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
          const field = e.currentTarget
          const caret = field.selectionEnd
          void drafts.savePreference('markdown:' + draftSlot, {
            caret, scroll: field.scrollTop, context: field.value.slice(Math.max(0, caret - 12), caret + 12),
          })
        }}
        onPaste={onPaste}
        placeholder={placeholder}
        aria-label="记录一条 MEMO"
        spellCheck={false}
      />}

      {!outline && suggestions.menu}
      {draft.conflict && (
        <div className="fl-notice" role="alert">
          已保存的日记有更新，已暂停自动同步。手动保存将使用当前草稿。
          <button className="fl-button" type="button" onClick={draft.reset}>放弃草稿并加载已保存版本</button>
        </div>
      )}
      {draft.emptied && !draft.conflict && (
        <div className="fl-notice" role="status">
          正文已清空，已暂停自动同步。
          <button className="fl-button" type="button" onClick={draft.reset}>恢复已保存内容</button>
        </div>
      )}
      <input
        ref={fileInput}
        type="file"
        accept="image/*"
        multiple
        className="fl-visually-hidden"
        onChange={onPickFiles}
      />

      <div className="fl-composer-bar">
        {!outline && <FormatToolsBar
          tools={tools}
          table={{ onClick: tableTool.openTable }}
          imageSlot={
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
          }
        />}
        <div className="fl-composer-side">
          {(draft.status || saveStatus) && (
            <span className="fl-draft-status" role="status">{draft.status || saveStatus}</span>
          )}
          {imageError !== null ? (
            <span className="fl-attach-error" role="alert">
              {imageError}
            </span>
          ) : null}
          {value.length > 0 ? (
            <span className="fl-composer-count" aria-hidden="true">
              {value.length} 字
            </span>
          ) : null}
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
          draft={tableTool.dialog.draft}
          replacing={tableTool.dialog.range !== null}
          onApply={tableTool.applyTable}
          onClose={tableTool.closeTable}
        />
      ) : null}
    </div>
  )
}
