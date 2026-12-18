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
import { continueListOnEnter, createFormatTools } from './format-tools.ts'
import { fileFromImageUrl, prepareImage, readClipboardImages } from './image-attach.ts'
import type { PreparedImage } from './image-attach.ts'
import { TableEditor, useTableTool } from './TableEditor.tsx'

import { dayOf, memoFragmentAtCaret, suggestTags, tagFragmentAtCaret } from '@flomo/core'
import type { Memo, TagFragment, TagStat } from '@flomo/core'

/** Largest height the textarea grows to before it starts scrolling. */
const MAX_HEIGHT = 320

export interface ComposerProps {
  /** Called with the trimmed body on commit; images live in the body itself. */
  onSubmit: (content: string) => void
  /** Uploads one image and resolves to its media ref. */
  onAddImage: (bytes: Uint8Array, mime: string) => Promise<string>
  /** Tags already in the corpus, for completion. */
  knownTags?: readonly TagStat[]
  /** Disables submission while a save is in flight, when desired. */
  disabled?: boolean
  placeholder?: string
  /** Text the box starts with — the deep-link capture preset. Read on mount only. */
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
  // The preset is read once: a later prop change must not clobber what the
  // user has already typed on top of it.
  const [value, setValue] = useState(initialValue ?? '')
  const [fragment, setFragment] = useState<TagFragment | null>(null)
  const [active, setActive] = useState(0)
  const [memoFrag, setMemoFrag] = useState<{ start: number; query: string } | null>(null)
  const [activeMemo, setActiveMemo] = useState(0)
  const [busyImage, setBusyImage] = useState(false)
  const [imageError, setImageError] = useState<string | null>(null)
  const textarea = useRef<HTMLTextAreaElement>(null)
  const fileInput = useRef<HTMLInputElement>(null)

  const suggestions = useMemo(
    () => (fragment === null || memoFrag !== null ? [] : suggestTags(fragment.query, knownTags)),
    [fragment, memoFrag, knownTags],
  )
  const open = suggestions.length > 0 && memoFrag === null

  // The @ quick-quote menu: recent memos, filtered by what follows the @.
  const memoSuggestions = useMemo(() => {
    if (memoFrag === null) return []
    const query = memoFrag.query.toLowerCase()
    return recentMemos
      .filter((memo) => query === '' || memo.content.toLowerCase().includes(query))
      .slice(0, 8)
  }, [memoFrag, recentMemos])
  const memoOpen = memoSuggestions.length > 0

  /**
   * Recompute the `#` fragment under the caret.
   *
   * Read from the live DOM rather than from `value`, because React state is a
   * render behind the keystroke that just happened.
   */
  const syncFragment = useCallback(() => {
    const el = textarea.current
    if (!el) return
    const caret = el.selectionStart ?? el.value.length
    setFragment(tagFragmentAtCaret(el.value, caret))
    setMemoFrag(memoFragmentAtCaret(el.value, caret))
    setActive(0)
    setActiveMemo(0)
  }, [])



  const resize = useCallback(() => {
    const el = textarea.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, MAX_HEIGHT)}px`
  }, [])

  /** Replace the open @-fragment with a reference to the chosen memo. */
  const acceptMemo = useCallback(
    (memo: Memo) => {
      const el = textarea.current
      const frag = memoFrag
      if (!el || frag === null) return
      const caret = el.selectionStart ?? el.value.length
      const next = `${el.value.slice(0, frag.start)}@[${memo.id}] ${el.value.slice(caret)}`
      const nextCaret = frag.start + memo.id.length + 4
      setValue(next)
      setMemoFrag(null)
      setActiveMemo(0)
      requestAnimationFrame(() => {
        const node = textarea.current
        if (node === null) return
        node.focus()
        node.setSelectionRange(nextCaret, nextCaret)
        syncFragment()
        resize()
      })
    },
    [memoFrag, syncFragment, resize],
  )

  useEffect(resize, [value, resize])

  // A preset injected after mount (批注): replaces the draft when it is empty,
  // appends otherwise, and pulls focus with the caret at the end.
  useEffect(() => {
    if (preset === undefined || preset === '') return
    setValue((current) => {
      const base = current.trim()
      if (base === '') return preset
      return `${base}${base.endsWith(' ') ? '' : ' '}${preset}`
    })
    requestAnimationFrame(() => {
      const node = textarea.current
      if (node === null) return
      node.focus()
      const end = node.value.length
      node.setSelectionRange(end, end)
      resize()
    })
  }, [preset, resize])

  useEffect(() => {
    if (autoFocus) textarea.current?.focus()
  }, [autoFocus])

  useEffect(() => {
    // Runs on mount and again whenever the token changes, so a host can both ask
    // for focus later and leave the prop off entirely to opt out.
    if (focusToken === undefined) return
    textarea.current?.focus()
  }, [focusToken])

  /**
   * Replace the fragment under the caret with a complete tag.
   * @param tag - the tag to insert, without its `#`.
   */
  const accept = useCallback(
    (tag: string) => {
      const el = textarea.current
      if (!el || fragment === null) return
      const caret = el.selectionStart ?? el.value.length
      const next = `${value.slice(0, fragment.start)}#${tag} ${value.slice(caret)}`
      // A trailing space so the next word does not get absorbed into the tag.
      const nextCaret = fragment.start + tag.length + 2

      setValue(next)
      setFragment(null)
      setActive(0)
      requestAnimationFrame(() => {
        const node = textarea.current
        if (node === null) return
        node.focus()
        node.setSelectionRange(nextCaret, nextCaret)
        resize()
      })
    },
    [fragment, value, resize],
  )

  // One shared set of text transforms bound to this textarea: the toolbar and
  // the format menu both drive them, and `commit` keeps the value state, the
  // caret, tag completion and the auto-height in step afterwards. Defined
  // before its users below — submit, the image inliner, the keydown handler.
  const commitValue = useCallback(
    (next: string, caret: number) => {
      setValue(next)
      requestAnimationFrame(() => {
        const node = textarea.current
        if (node === null) return
        node.focus()
        node.setSelectionRange(caret, caret)
        syncFragment()
        resize()
      })
    },
    [syncFragment, resize],
  )
  const tools = useMemo(() => createFormatTools(() => textarea.current, commitValue), [commitValue])
  const tableTool = useTableTool(() => textarea.current, commitValue)

  const submit = useCallback(async () => {
    const text = value.trim()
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
    setValue('')
    setFragment(null)
    setActive(0)
    // Re-focus after React commits the cleared value, so the caret never jumps.
    requestAnimationFrame(() => {
      textarea.current?.focus()
      resize()
    })
  }, [value, disabled, onSubmit, resize, keepValueOnSubmit])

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

  const handleKeyDown = useCallback(
    (event: KeyboardEvent<HTMLTextAreaElement>) => {
      // The completion menu owns the navigation keys only while it is open, so
      // Enter still inserts a newline the rest of the time.
      if (open) {
        if (event.key === 'ArrowDown') {
          event.preventDefault()
          setActive((index) => (index + 1) % suggestions.length)
          return
        }
        if (event.key === 'ArrowUp') {
          event.preventDefault()
          setActive((index) => (index - 1 + suggestions.length) % suggestions.length)
          return
        }
        if (event.key === 'Enter' || event.key === 'Tab') {
          const chosen = suggestions[active]
          if (chosen !== undefined) {
            event.preventDefault()
            void accept(chosen.tag)
            return
          }
        }
        if (event.key === 'Escape') {
          event.preventDefault()
          setFragment(null)
          return
        }
      }

      // A list line hands its marker to the next line — same bullet, next
      // number, fresh task box — so `*`, `1.` and `[ ]` never get retyped.
      // Anything that is not a list line keeps the plain newline.
      if (
        event.key === 'Enter' &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey &&
        !event.shiftKey
      ) {
        const el = textarea.current
        const caret = el?.selectionStart ?? -1
        if (el !== null && caret >= 0 && caret === el.selectionEnd) {
          const next = continueListOnEnter(el.value, caret)
          if (next !== null) {
            event.preventDefault()
            commitValue(next.value, next.caret)
            return
          }
        }
      }

      if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
        event.preventDefault()
        void submit()
      }
    },
    [open, suggestions, active, accept, commitValue, submit],
  )

  const canSend = value.trim().length > 0 && !disabled

  return (
    <div className={tall ? 'fl-composer fl-composer-tall' : 'fl-composer'}>
      <textarea
        ref={textarea}
        value={value}
        onChange={(event) => {
          setValue(event.target.value)
          syncFragment()
        }}
        onKeyDown={handleKeyDown}
        onKeyUp={syncFragment}
        onClick={syncFragment}
        onSelect={syncFragment}
        onBlur={() => setFragment(null)}
        onPaste={onPaste}
        placeholder={placeholder}
        aria-label="记录一条 MEMO"
        spellCheck={false}
      />

      {memoOpen ? (
        <div className="fl-suggest" role="listbox" aria-label="快速引用">
          {memoSuggestions.map((memo, index) => (
            <button
              key={memo.id}
              type="button"
              role="option"
              aria-selected={index === activeMemo}
              className="fl-suggest-item fl-suggest-memo"
              data-active={index === activeMemo ? 'true' : 'false'}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => acceptMemo(memo)}
            >
              <span className="fl-suggest-memo-text">
                {memo.content.split('\n')[0]?.slice(0, 40) || '（空）'}
              </span>
              <span className="fl-nav-count">{dayOf(memo.createdAt).slice(5)}</span>
            </button>
          ))}
        </div>
      ) : null}

      {open ? (
        // A listbox with `option` children directly: wrapping each option in an
        // `li` would be invalid inside a listbox role.
        <div className="fl-suggest" role="listbox" aria-label="标签建议">
          {suggestions.map((stat, index) => (
            <button
              key={stat.tag}
              type="button"
              role="option"
              aria-selected={index === active}
              className="fl-suggest-item"
              data-active={index === active ? 'true' : 'false'}
              // Keeps focus in the textarea so the click does not blur the
              // field and close the menu before the click lands.
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => accept(stat.tag)}
            >
              <span>#{stat.tag}</span>
              <span className="fl-nav-count">{stat.count}</span>
            </button>
          ))}
        </div>
      ) : null}

      <input
        ref={fileInput}
        type="file"
        accept="image/*"
        multiple
        className="fl-visually-hidden"
        onChange={onPickFiles}
      />

      <div className="fl-composer-bar">
        <FormatToolsBar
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
        />
        <div className="fl-composer-side">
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
            title={canSend ? '发送（Ctrl/Cmd + Enter）' : '先写点什么'}
            aria-label="发送"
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
