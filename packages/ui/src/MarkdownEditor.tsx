import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ComponentProps, KeyboardEvent, ReactNode, RefObject } from 'react'
import { findAddress, nodeRef, wikiParagraphs, type Memo } from '@flomo/core'
import { diaryLine, referencesTo } from './journal.ts'
import type { Bookmark } from './diary-review.ts'
import { EditorCommands, type Command } from './EditorCommands.tsx'
import { commands } from './slash-commands.ts'
import { tidyMarkdown } from './smart-edit.ts'
import { ReadingEditor } from './ReadingView.tsx'
import { NoteActionsContext } from './EditorSafety.tsx'
import { ChapterTools, TransferBlock } from './ChapterTools.tsx'
import { useInlineTools } from './InlineTools.tsx'
import { lastPosition } from './editor-position.ts'
import { EditorMode } from './EditorMode.tsx'
import { headingTargets } from './markdown-anchors.ts'
import { MarkdownPreview } from './MarkdownPreview.tsx'
import { HeadingContext, WikiContext } from './MarkdownBody.tsx'
import { MarkdownLive, markdownScroller, revealCaret } from './MarkdownLive.tsx'
import { resizeImage } from './image-size.ts'
import type { ImageChange } from './image-size.ts'
import type { EditorDrafts } from './editor-drafts.ts'
import { useMarkdownUndo } from './useMarkdownUndo.ts'
import type { MarkdownBodyProps } from './MarkdownBody.tsx'
import type { DiaryNavigation } from './DiaryTools.tsx'
import type { FormatTools } from './format-tools.ts'
import { clearFormatting, continueListOnEnter, selectionPair } from './format-tools.ts'
import { markdownBlock, markdownIndex, markdownTask } from './markdown-edit.ts'
import { formatActions, keyTitle, markdownKeys } from './markdown-keys.ts'
import { ShareFragment } from './ShareFragment.tsx'
import { MediaTools } from './MediaTools.tsx'
import { GalleryTool } from './GalleryTool.tsx'
import { hasGalleryGroup } from './gallery-edit.ts'
import type { LiveMatches } from './live-find.ts'
import { MarkdownFind } from './MarkdownFind.tsx'
import { sectionAt } from './outline.ts'
import { Outline } from './Outline.tsx'
import { updateDocument } from './markdown-document.ts'

interface Props extends Pick<MarkdownBodyProps, 'readImage' | 'onTagClick' | 'onLinkClick' | 'onMemoOpen'> {
  header: ComponentProps<typeof EditorMode>
  field: RefObject<HTMLTextAreaElement>
  value: string
  tools: FormatTools
  commit: (text: string, caret: number, end?: number) => void
  navigation?: DiaryNavigation
  memoId?: string
  memos?: readonly Memo[]
  drafts?: EditorDrafts
  suggestions: ReactNode
  openTable: () => void
  pickImage?: () => void
  editTable: (offset: number, row: number, column: number) => void
  dropImage: (data: DataTransfer, at?: number) => void
  children: ReactNode
}

const formatIcons = {
  bold: <b>B</b>, italic: <i>I</i>, underline: <u>U</u>, strike: <s>S</s>,
  mark: <mark className="fl-md-mark">H</mark>, wiki: <code>[[ ]]</code>, code: <code>&lt;/&gt;</code>, math: '∑', sup: <span>x<sup>2</sup></span>, sub: <span>x<sub>2</sub></span>,
}

/** Measure wrapped lines only for explicit selection and navigation gestures. */
function lineBox(el: HTMLTextAreaElement, at: number, end = at) {
  const style = getComputedStyle(el)
  const mirror = document.createElement('div')
  Object.assign(mirror.style, {
    position: 'fixed', left: '0', top: '0', visibility: 'hidden', pointerEvents: 'none',
    width: el.clientWidth + 'px', boxSizing: 'border-box', font: style.font, padding: style.padding,
    lineHeight: style.lineHeight, letterSpacing: style.letterSpacing, tabSize: style.tabSize,
    whiteSpace: 'pre-wrap', overflowWrap: 'break-word', wordBreak: style.wordBreak,
  })
  const marker = document.createElement('span')
  marker.textContent = el.value.slice(at, end) || (el.value[at] === '\n' ? '\u200b' : el.value[at] || '\u200b')
  mirror.append(el.value.slice(0, at), marker)
  if (end > at) {
    const newline = el.value.indexOf('\n', end)
    mirror.append(el.value.slice(end, newline < 0 ? undefined : newline))
  }
  document.body.append(mirror)
  const rect = marker.getClientRects()[0] ?? marker.getBoundingClientRect()
  const box = { top: marker.offsetTop, x: rect.left + rect.width / 2 }
  mirror.remove()
  return box
}

export function MarkdownEditor({ header, field, value, tools, commit, navigation, drafts, suggestions, editTable, openTable, pickImage, dropImage, children, memoId, memos, ...actions }: Props) {
  const reading = useContext(ReadingEditor)
  const notes = useContext(NoteActionsContext)
  const wiki = useMemo(() => ({ memos: memos ?? [], memoId, open: actions.onLinkClick }), [memos, memoId, actions.onLinkClick])
  const slot = memoId ? 'memo:' + memoId : header.diary?.slot
  useMarkdownUndo(field, drafts, slot, value, commit)
  const [last] = useState(() => slot && lastPosition(drafts, slot, value))
  const [chapters, setChapters] = useState(false)
  const [transfer, setTransfer] = useState<number>()
  const [extra, setExtra] = useState(false)
  const keys = useMemo(() => markdownKeys(drafts), [drafts])
  const [palette, setPalette] = useState<{ start: number; end: number; value: string }>()
  const showPalette = () => {
    const el = field.current
    if (!el) return
    setSelection(undefined)
    setPalette({ start: el.selectionStart, end: el.selectionEnd, value: el.value })
  }
  const [preview, setPreview] = useState(false)
  const [center, setCenter] = useState(() => drafts?.preference<boolean>('typewriter', false) === true)
  // Focus: everything but the block under the caret fades. A per-editor
  // preference like the typewriter, because it suits the long diary and not a
  // two-line note.
  const [focus, setFocus] = useState(() => drafts?.preference<boolean>('focus', false) === true)
  const [inline, setInline] = useState(() => drafts?.preference<boolean>('markdown-live', true) !== false)
  const [find, setFind] = useState<{ replace: boolean; initial: string }>()
  const [matches, setMatches] = useState<LiveMatches>()
  const live = inline && !preview
  const [selection, setSelection] = useState<{ top: number; x: number; start: number; end: number }>()
  const selectingIme = useRef(false)
  const [notice, setNotice] = useState('')
  const inlineTools = useInlineTools(field, commit, setNotice)
  const rendered = useRef<HTMLDivElement>(null)
  const progress = useRef<HTMLProgressElement>(null)
  useEffect(() => {
    const el = field.current
    if (!el) return
    let soft = false
    const key = (e: globalThis.KeyboardEvent) => { soft = e.key === 'Enter' && e.shiftKey }
    const reset = () => { soft = false }
    const input = (event: InputEvent) => {
      if (event.isComposing || !event.cancelable || !['insertParagraph', 'insertLineBreak'].includes(event.inputType)) return
      if (soft) { reset(); return }
      if (el.selectionStart !== el.selectionEnd) return
      const edit = continueListOnEnter(el.value, el.selectionStart)
      if (!edit) return
      event.preventDefault()
      commit(edit.value, edit.caret)
    }
    el.addEventListener('keydown', key)
    el.addEventListener('keyup', reset)
    el.addEventListener('beforeinput', input)
    return () => {
      el.removeEventListener('keydown', key)
      el.removeEventListener('keyup', reset)
      el.removeEventListener('beforeinput', input)
    }
  }, [field, commit])
  const target = navigation?.target
  const day = header.diary?.slot.slice(6)
  const star = (line: number) => {
    if (!drafts || !day) return
    const hit = diaryLine(day, value, line)
    if (!hit) { setNotice('请先选择一段日记正文。'); return }
    const stars = drafts.preference<Bookmark[]>('node-stars', [])
    const prior = stars.find(b => b.day === day && findAddress(hit.rows, b) === hit.at)
    const next = prior ? stars.filter(b => b !== prior) : [{ ...hit.address, title: hit.title }, ...stars]
    void drafts.savePreference('node-stars', next).then(ok => setNotice(
      ok ? prior ? '已移除书签' : '已添加到日记回顾的书签' : '本机存储不可用，书签仅本次有效。'))
  }
  const diaryActions = day && navigation ? (line: number) => {
    const hit = diaryLine(day, value, line)
    if (!hit) return null
    const starred = drafts?.preference<Bookmark[]>('node-stars', []).some(b =>
      b.day === day && findAddress(hit.rows, b) === hit.at)
    const links = referencesTo(hit.address, hit.rows, memos ?? [], drafts)
    return <>
      {drafts && <button type="button" onClick={() => star(line)}>{starred ? '移除书签' : '添加书签'}</button>}
      <button type="button" onClick={async () => {
        try { await navigator.clipboard.writeText(nodeRef(hit.address)); setNotice('已复制段落引用') }
        catch { setNotice('浏览器不允许复制，请检查剪贴板权限。') }
      }}>复制段落引用</button>
      {!!links.length && <details className="fl-references">
        <summary>引用此段的日记段落 · {links.length}</summary>
        {links.map(b => <button type="button" key={nodeRef(b)} disabled={header.busy}
          onClick={() => navigation.open(b.day, b)}>{b.day} · {b.title}</button>)}
      </details>}
    </>
  } : undefined
  const referenceActions = memoId ? (line: number) => {
    const paragraph = wikiParagraphs(value).find(part => part.line === line)
    if (!paragraph) return null
    const lines = value.split('\n')
    const source = lines[line]
    if (!source?.trim()) return null
    const create = async (embed: boolean) => {
      let next = value
      let id = paragraph.id
      if (!id) {
        const used = new Set(Array.from(value.matchAll(/[ \t]+\^([a-zA-Z0-9-]{1,64})[ \t]*$/gm), m => m[1]))
        do { id = crypto.randomUUID().replaceAll('-', '').slice(0, 10) } while (used.has(id))
        lines[line] = source.replace(/[ \t]+$/, '') + ' ^' + id
        next = lines.join('\n')
      }
      const label = (paragraph.text || source).replace(/[\r\n|]/g, ' ').replace(/\]\]/g, ']').trim().slice(0, 48) || '引用段落'
      const target = 'memo:' + memoId + '#^' + id + '|' + label
      try {
        await navigator.clipboard.writeText((embed ? '!' : '') + '[[' + target + ']]')
        if (next !== value) commit(next, next.split('\n').slice(0, line).join('\n').length + (line ? 1 : 0) + lines[line]!.length)
        setNotice(next === value ? embed ? '已复制段落嵌入' : '已复制段落引用'
          : (embed ? '已添加段落标识并复制嵌入' : '已添加段落标识并复制引用') + '，保存后生效')
      } catch { setNotice('浏览器不允许复制，请检查剪贴板权限。') }
    }
    return <>
      <button type="button" onClick={() => void create(false)}>复制段落引用</button>
      <button type="button" onClick={() => void create(true)}>复制段落嵌入</button>
    </>
  } : undefined
  const previous = useRef<ReturnType<typeof updateDocument>>()
  const doc = useMemo(() => updateDocument(value, previous.current, field.current?.selectionEnd), [value, field])
  useLayoutEffect(() => { previous.current = doc }, [doc])
  const { rows, headings, prose } = doc
  const gallery = useMemo(() => value.includes('![') && hasGalleryGroup(rows), [rows, value])
  const location = useMemo(() => target ? markdownIndex(value, target).location : undefined, [value, target])
  const paragraphActions = (line: number) => <>
    {referenceActions?.(line)}
    {notes && <button type="button" onClick={() => setTransfer(rows.findIndex(r => r.line === line))}>提取或移动段落</button>}
  </>
  const [directory, setDirectory] = useState(() => drafts?.preference('md-directory', true) ?? true)
  const [section, setSection] = useState(0)
  const updateSection = () => {
    const el = field.current
    if (el && headings.length && el.selectionStart === el.selectionEnd && el.ownerDocument.activeElement === el) {
      const at = el.selectionStart
      let left = 0, right = headings.length
      while (left < right) {
        const mid = (left + right) >>> 1
        if (headings[mid]!.start <= at) left = mid + 1
        else right = mid
      }
      setSection(headings[left - 1]?.line ?? 0)
    }
  }
  const directoryPanel = useRef<HTMLElement>(null)
  const search = (replace: boolean) => {
    const el = field.current
    const initial = el?.value.slice(el.selectionStart, el.selectionEnd) ?? ''
    setFind({ replace, initial: initial.includes('\n') ? '' : initial })
    setSelection(undefined)
  }
  const showDirectory = live && !reading && directory && !header.writing && headings.length >= 2
  const trackHeadings = live && (showDirectory || !!reading) && headings.length > 0
  const track = () => {
    const el = field.current
    if (!el || !trackHeadings) return
    const panel = markdownScroller(el)
    const clip = el.closest<HTMLElement>('.fl-md-clip[data-active=true]')
    const bounds = panel.getBoundingClientRect()
    const top = bounds.top + 5
    if (clip) {
      const active = clip.getBoundingClientRect()
      if (active.bottom > top && active.top < bounds.bottom) {
        const line = Number(clip.dataset.line)
        setSection(headings[sectionAt(headings, line)]?.line ?? 0)
        return
      }
    }
    const nodes = panel.children
    // Rows are laid out in document order. Skip the trailing hidden textarea
    // and floating menu, which need not be below the last rendered row.
    let high = nodes.length - 1
    while (high >= 0 && nodes[high]!.matches('.fl-block-menu, .fl-active-grip, .fl-md-clip[data-active=false]')) high--
    let low = 0
    while (low < high) {
      const mid = Math.floor((low + high) / 2)
      if (nodes[mid]!.getBoundingClientRect().bottom <= top) low = mid + 1
      else high = mid
    }
    const line = Number(nodes[low]?.getAttribute('data-line') ?? 0)
    setSection(headings[sectionAt(headings, line)]?.line ?? 0)
  }
  useLayoutEffect(() => { track() }, [trackHeadings, headings.length])
  useLayoutEffect(() => {
    const nav = directoryPanel.current
    const button = nav?.querySelector('[aria-current=true]')
    if (!nav || !button || !nav.clientHeight) return
    const { top, bottom } = button.getBoundingClientRect()
    const box = nav.getBoundingClientRect()
    if (top < box.top) nav.scrollTop += top - box.top
    else if (bottom > box.bottom) nav.scrollTop += bottom - box.bottom
  }, [showDirectory, section, headings.length])

  const jump = (start: number, end = start) => {
    const el = field.current
    if (!el) return
    el.focus({ preventScroll: true })
    el.setSelectionRange(start, end)
    setSection(headings.filter(h => h.start <= start).at(-1)?.line ?? 0)
    if (!live) el.scrollTop = Math.max(0, lineBox(el, start).top - 36)
    el.dispatchEvent(new Event('select'))
    if (live) revealCaret(el, center && header.writing ? markdownScroller(el).clientHeight / 2 - 14 : 4)
    markdownScroller(el).scrollIntoView({ block: 'nearest' })
    setNotice('')
  }
  // Keep the reading outline mounted while the card is being edited. Only
  // publish structural changes. Body edits still update the jump offsets.
  const latest = useRef({ jump, headings })
  const published = useRef<{ headings: typeof headings; section: number }>()
  useLayoutEffect(() => {
    latest.current = { jump, headings }
    if (!reading) return
    const previous = published.current
    if (previous && previous.section === section && previous.headings.length === headings.length &&
      previous.headings.every((h, i) => h.line === headings[i]!.line && h.title === headings[i]!.title && h.level === headings[i]!.level)) return
    published.current = { headings, section }
    reading({ headings, current: headings.findIndex(h => h.line === section), jump(index) {
      const h = latest.current.headings[index]
      if (h) latest.current.jump(h.start)
    } })
  })
  useLayoutEffect(() => () => { published.current = undefined; reading?.() }, [reading])
  const targets = live && value.includes('](#') ? headingTargets<() => void>() : null
  if (targets) for (const h of headings) targets.add(h.title, () => jump(h.start))
  useEffect(() => {
    if (!target) return
    if (location === undefined) setNotice('原条目已修改或移除，已打开当天日记。')
    else {
      const row = rows.find(r => r.start === location)
      const word = target.match
      const at = word && row ? row.source.toLocaleLowerCase().indexOf(word.toLocaleLowerCase(), row.prefix) : -1
      if (word && at >= 0) jump(location + at, location + at + word.length)
      else jump(location)
    }
    navigation?.consumed()
  }, [target, location])

  const block = (level: number) => {
    const el = field.current
    if (!el) return
    const edit = markdownBlock(el.value, el.selectionStart, level)
    if (edit) commit(edit.value, edit.caret)
    else {
      el.focus()
      setNotice('代码块中保留原文。')
    }
  }
  const clear = () => {
    const el = field.current
    if (!el) return
    const edit = clearFormatting(el.value, el.selectionStart, el.selectionEnd)
    if (edit) commit(edit.value, edit.caret, edit.selectionEnd)
    else setNotice('没有可清除的文字格式。')
    setSelection(undefined)
  }
  const shortcut = (event: KeyboardEvent<HTMLDivElement>) => {
    const el = field.current
    if (!el || event.target !== el || event.defaultPrevented || event.nativeEvent.isComposing || event.keyCode === 229) return
    if (event.key === 'Escape' && find) {
      setFind(undefined)
      event.preventDefault()
      event.stopPropagation()
      return
    }
    if (event.key === 'Escape' && selection !== undefined) {
      setSelection(undefined)
      event.preventDefault()
      event.stopPropagation()
      return
    }
    if (!event.ctrlKey && !event.metaKey) return
    const key = event.key.toLowerCase()
    if (key === 'k' && !event.altKey && !event.shiftKey) {
      event.preventDefault()
      event.stopPropagation()
      showPalette()
      return
    }
    if (!event.altKey && !event.shiftKey && key === '\\') {
      event.preventDefault()
      event.stopPropagation()
      clear()
      return
    }
    if (!event.altKey && !event.shiftKey && (key === 'f' || key === 'h')) {
      event.preventDefault()
      event.stopPropagation()
      search(key === 'h')
      return
    }
    if (event.altKey && /^[1-6]$/.test(key)) {
      event.preventDefault()
      if (!event.repeat) block(Number(key))
    }
  }
  const syncScroll = () => {
    const el = field.current
    const view = rendered.current
    if (!el || (!view && !progress.current)) return
    const panel = markdownScroller(el)
    const length = panel.scrollHeight - panel.clientHeight
    const ratio = length > 0 ? Math.min(1, Math.max(0, panel.scrollTop / length)) : 0
    if (progress.current) {
      progress.current.hidden = length <= 1
      progress.current.value = ratio
      progress.current.title = '阅读进度 ' + Math.round(ratio * 100) + '%'
    }
    if (view) view.scrollTop = ratio * (view.scrollHeight - view.clientHeight)
  }
  const frame = useRef(0)
  const onScroll = () => {
    cancelAnimationFrame(frame.current)
    frame.current = requestAnimationFrame(() => { select(); syncScroll(); track() })
  }
  useLayoutEffect(() => () => cancelAnimationFrame(frame.current), [])
  useLayoutEffect(() => { if (live) syncScroll() }, [value, live, header.writing, center])
  useLayoutEffect(() => {
    const el = field.current
    const parent = el?.closest<HTMLElement>('.fl-md-source')
    const menu = parent?.querySelector<HTMLElement>('.fl-slash')
    if (!el || !menu || !parent) return
    const viewport = window.visualViewport
    let animation = 0
    let caret = -1
    let width = -1
    let offset = 0
    const place = () => {
      animation = 0
      if (caret !== el.selectionStart || width !== el.clientWidth) {
        caret = el.selectionStart
        width = el.clientWidth
        offset = lineBox(el, caret).top
      }
      const top = el.getBoundingClientRect().top + offset - el.scrollTop
      const upper = viewport?.offsetTop ?? 0
      const above = top - upper - 12
      const below = upper + (viewport?.height ?? window.innerHeight) - top - 38
      const flip = below < Math.min(240, menu.scrollHeight) && above > below
      const room = Math.max(84, flip ? above : below)
      // Seven full command rows plus menu padding and borders.
      menu.style.maxHeight = Math.min(290, room) + 'px'
      menu.style.top = top - parent.getBoundingClientRect().top + (flip ? -menu.offsetHeight - 8 : 28) + 'px'
    }
    const follow = (event: Event) => {
      if (event.target === menu) return
      if (event.type === 'resize') width = -1
      if (!animation) animation = requestAnimationFrame(place)
    }
    place()
    window.addEventListener('scroll', follow, true)
    window.addEventListener('resize', follow)
    viewport?.addEventListener('resize', follow)
    return () => {
      cancelAnimationFrame(animation)
      window.removeEventListener('scroll', follow, true)
      window.removeEventListener('resize', follow)
      viewport?.removeEventListener('resize', follow)
    }
  }, [suggestions, live, preview, field, value])
  // Once the field is capped by CSS, reflowing it at height:auto on every
  // keystroke cannot change its size. Measure again when the content fits.
  const capped = useRef(false)
  const fitSource = (el: HTMLTextAreaElement) => {
    const scroll = el.scrollTop
    el.style.height = 'auto'
    const height = el.scrollHeight
    el.style.height = 'calc(' + height + 'px + var(--flomo-source-room, 0px))'
    el.scrollTop = scroll
    capped.current = height > el.clientHeight + 2
  }
  useLayoutEffect(() => {
    const el = field.current
    if (!el || live) return
    capped.current = false
    let width = el.clientWidth
    const observer = new ResizeObserver(() => {
      if (el.clientWidth === width) return
      width = el.clientWidth
      fitSource(el)
      syncScroll()
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [preview, field, header.writing, live])
  useLayoutEffect(() => {
    const el = field.current
    if (!el || live) return
    if (!capped.current || el.scrollHeight <= el.clientHeight + 2) fitSource(el)
    syncScroll()
  }, [preview, field, value, header.writing, live])
  useLayoutEffect(() => {
    // Changing the view can change every line wrap. Keep the caret visible
    // when returning to the full source or the narrow split column.
    const el = field.current
    if (!el || live || el.ownerDocument.activeElement !== el) return
    const top = lineBox(el, el.selectionDirection === 'backward' ? el.selectionStart : el.selectionEnd).top
    if (top < el.scrollTop || top + 30 > el.scrollTop + el.clientHeight) el.scrollTop = Math.max(0, top - 36)
    syncScroll()
  }, [preview, field, live])
  const select = () => {
    const el = field.current
    if (!el || selectingIme.current || el.selectionStart === el.selectionEnd || document.activeElement !== el) return setSelection(undefined)
    const { selectionStart: start, selectionEnd: end } = el
    if (!el.value.slice(start, end).trim()) return setSelection(undefined)
    const scroller = markdownScroller(el)
    const bounds = scroller.getBoundingClientRect()
    const fieldBox = el.getBoundingClientRect()
    const box = lineBox(el, start, end)
    const y = box.top - el.scrollTop + fieldBox.top - bounds.top
    if (y < -22 || y > scroller.clientHeight) return setSelection(undefined)
    const top = y + bounds.top > (window.visualViewport?.offsetTop ?? 0) + 48 ? y - 46 : y + 30
    setSelection({ top, x: box.x + fieldBox.left - bounds.left, start, end })
  }
  useEffect(() => { setExtra(false) }, [selection?.start, selection?.end])
  useEffect(() => {
    // Wait for the live row to switch back to native selection geometry.
    const el = field.current
    if (!el) return
    let frame = 0
    const reposition = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(select)
    }
    const begin = () => { selectingIme.current = true; setSelection(undefined) }
    const finish = () => { selectingIme.current = false; reposition() }
    el.addEventListener('select', reposition)
    el.addEventListener('compositionstart', begin)
    el.addEventListener('compositionend', finish)
    window.addEventListener('resize', reposition)
    return () => {
      cancelAnimationFrame(frame)
      el.removeEventListener('select', reposition)
      el.removeEventListener('compositionstart', begin)
      el.removeEventListener('compositionend', finish)
      window.removeEventListener('resize', reposition)
    }
  }, [field])
  const check = (line: number) => {
    const el = field.current
    const next = markdownTask(value, line)
    if (el && next) commit(next, el.selectionStart, el.selectionEnd)
  }
  const resize = (source: string, start: number, index: number, url: string, alt: string, width?: ImageChange) => {
    const el = field.current
    if (!el || el.value.slice(start, start + source.length) !== source) return false
    const edit = resizeImage(source, index, url, alt, width)
    if (!edit) return false
    const position = (at: number) => start + edit.position(at - start)
    commit(el.value.slice(0, start) + edit.value + el.value.slice(start + source.length),
      position(el.selectionStart), position(el.selectionEnd))
    return true
  }
  const actionsForPalette = (): Command[] => {
    const scope = palette?.start === palette?.end ? '整篇' : '选区'
    const tidy = (mode: 'chinese' | 'blank' | 'clean') => () => {
      const el = field.current!
      const edit = tidyMarkdown(el.value, el.selectionStart, el.selectionEnd, mode)
      if (!edit) return setNotice('没有需要整理的内容。')
      commit(edit.value, edit.caret, edit.selectionEnd)
      setNotice('已整理' + scope + '，可撤销。')
    }
    return [
      ...inlineTools.actions,
      ...(headings.length ? [{ name: '章节管理', terms: '目录 移动 排序 编辑本节', run: () => setChapters(true) }] : []),
      { name: '整理中文排版', hint: scope, terms: '中英文 空格 标点', run: tidy('chinese') },
      { name: '压缩连续空行', hint: scope, run: tidy('blank') },
      { name: '清理跟踪参数和零宽空格', hint: scope, terms: '粘贴 网址 链接', run: tidy('clean') },
      { name: '清除文字格式', hint: 'Ctrl/⌘ + \\', terms: '清除格式', run: clear },
      { name: '插入或编辑表格', hint: '/table', run: openTable },
      ...(pickImage ? [{ name: '插入图片', hint: '/image', run: pickImage }] : []),
      { name: '查找本篇', hint: 'Ctrl/⌘ + F', run: () => search(false) },
      { name: '查找与替换', hint: 'Ctrl/⌘ + H', run: () => search(true) },
      ...formatActions.map(([id, name, a, b]) => ({ name, hint: keys[id] && 'Ctrl/⌘ + ' + keys[id], run: () => tools.wrapSelection(a, b) })),
      ...commands.filter(([id]) => !['math', 'table', 'image'].includes(id)).map(([id, name, , template, terms]) => ({
        name, hint: '/' + id, terms, run: () => {
          if (id === 'footnote') return tools.insertFootnote()
          if (id === 'ol' || id === 'ul' || id === 'todo') return tools.toggleList(id === 'todo' ? 'task' : id)
          if (id === 'quote' || /^h\d$/.test(id)) return block(id === 'quote' ? 0 : Number(id[1]))
          const el = field.current!
          const before = el.selectionStart && el.value[el.selectionStart - 1] !== '\n' ? '\n' : ''
          const after = el.selectionEnd < el.value.length && el.value[el.selectionEnd] !== '\n' && !template.endsWith('\n') ? '\n' : ''
          const selected = el.value.slice(el.selectionStart, el.selectionEnd)
          const pos = id === 'code' ? 4 : id === 'mathblock' ? 3 : template.length
          tools.insertTemplate(before + template.slice(0, pos) + selected + template.slice(pos) + after, before.length + pos + selected.length)
        },
      })),
    ]
  }
  return <>
    {inlineTools.dialog}
    {chapters && <ChapterTools rows={rows} value={value} headings={headings} current={section}
      close={() => setChapters(false)} jump={at => { setChapters(false); requestAnimationFrame(() => jump(at)) }}
      apply={edit => { setChapters(false); requestAnimationFrame(() => commit(edit.value, edit.caret)) }} />}
    {transfer !== undefined && <TransferBlock rows={rows} index={transfer} memos={memos} memoId={memoId ?? header.history?.id}
      close={() => setTransfer(undefined)} apply={edit => {
        setTransfer(undefined)
        if (edit) requestAnimationFrame(() => commit(edit.value, edit.caret))
        setNotice(edit ? '已追加到目标笔记，正文修改可撤销。' : '已复制为新笔记。')
      }} />}
    {palette && <EditorCommands actions={actionsForPalette()} drafts={drafts}
      selectionText={palette.value.slice(palette.start, palette.end)} insertTemplate={tools.insertTemplate} close={action => {
      const el = field.current
      setPalette(undefined)
      if (!el) return
      // Release the modal before applying a native undoable textarea edit.
      requestAnimationFrame(() => {
        if (!el.isConnected) return
        el.focus({ preventScroll: true })
        if (el.value !== palette.value) { setNotice('正文已有变化，请重新选择。'); return }
        el.setSelectionRange(palette.start, palette.end)
        action?.run()
      })
    }} />}
    <EditorMode {...header}>
      <div className="fl-view-switch" role="group" aria-label="编辑视图">
        {(['原位', '源码', '分栏'] as const).map(name => (
          <button type="button" key={name} className="fl-md-eye"
            aria-label={name === '原位' ? '原位预览' : name === '分栏' ? '实时预览' : '源码'}
            title={name === '原位' ? '只展开正在编辑的标记' : name === '分栏' ? '分栏实时预览' : '显示完整 Markdown 源码'}
            aria-pressed={name === '原位' ? live : name === '分栏' ? preview : !live && !preview}
            onMouseDown={e => e.preventDefault()}
            onClick={() => {
              setFind(undefined)
              setPreview(name === '分栏' && !preview)
              if (name !== '分栏') {
                setInline(name === '原位')
                void drafts?.savePreference('markdown-live', name === '原位')
              }
              field.current?.focus({ preventScroll: true })
            }}>{name}</button>
        ))}
      </div>
      <button type="button" title="编辑命令 (Ctrl/⌘ + K)" aria-label="编辑命令" aria-haspopup="dialog"
        onMouseDown={e => e.preventDefault()} onClick={showPalette}>
        <svg width="17" height="17" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <rect x="1.5" y="2.5" width="15" height="13" rx="2.5"/><path d="m5 6 3 3-3 3m5 0h3"/>
        </svg>
      </button>
      {day && drafts && !header.writing && <button type="button" title="添加或移除光标所在段落的书签" aria-label="切换段落书签"
        onMouseDown={e => e.preventDefault()} onClick={() => {
          const el = field.current
          if (el) star(value.slice(0, el.selectionStart).split('\n').length - 1)
        }}><svg viewBox="0 0 16 18" width="14" height="16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
          <path d="M3 2h10v14l-5-3.5L3 16z" />
        </svg></button>}
      {header.writing && live && <button type="button" aria-pressed={center} title="让当前行保持在屏幕中间"
        onMouseDown={e => e.preventDefault()} onClick={() => {
          setCenter(!center)
          void drafts?.savePreference('typewriter', !center)
          field.current?.focus({ preventScroll: true })
        }}>打字机</button>}
      {/* Only where there is something to be distracted by: a note of a few
          lines has no other paragraphs to fade. Offered in every editor, not
          only under 专注写作 — editing a long note is exactly when it helps. */}
      {live && rows.length > 5 && <button type="button" aria-pressed={focus} title="淡化当前段落以外的内容"
        onMouseDown={e => e.preventDefault()} onClick={() => {
          setFocus(!focus)
          void drafts?.savePreference('focus', !focus)
          field.current?.focus({ preventScroll: true })
        }}>段落聚焦</button>}
      {value && <button type="button" title="查找与替换 (Ctrl+F)" aria-label="查找本篇" onClick={() => search(false)}>
        <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
          <circle cx="6.5" cy="6.5" r="5"/><path d="m10 10 4.5 4.5"/>
        </svg>
      </button>}
      {live && !reading && headings.length >= 2 && !header.writing && <button type="button" className="fl-directory-toggle"
        aria-pressed={directory} title="固定或收起侧边目录" onClick={() => {
          setDirectory(!directory)
          void drafts?.savePreference('md-directory', !directory)
        }}>侧栏</button>}
      {headings.length > 0 && <button type="button" aria-haspopup="dialog"
        onClick={() => setChapters(true)} title="搜索、移动或编辑章节">章节管理</button>}
      {last && <button type="button" disabled={last.caret > value.length}
        onClick={() => jump(last.caret)}>上次位置</button>}
      {headings.length > 0 && <label className="fl-md-choice fl-jump">
        <svg width="16" height="16" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
          <path d="M2 4h2m2 0h10M2 9h2m2 0h10M2 14h2m2 0h10" />
        </svg>
        目录
        <select aria-label="跳转到标题" value="" onChange={e => jump(headings[Number(e.target.value)]!.start)}>
          <option value="" disabled>跳转到标题</option>
          {headings.map((h, i) => <option key={h.line} value={i}>{'　'.repeat(h.level - 1)}{h.title.slice(0, 80)}</option>)}
        </select>
      </label>}
      <MediaTools field={field} value={value} readImage={actions.readImage} commit={commit} />
      {gallery && <GalleryTool field={field} rows={rows} value={value} readImage={actions.readImage} commit={commit} />}
      <label className="fl-md-choice" title="标题或引用">
        <strong>H</strong>⌄
        <select aria-label="标题或引用" value="" onChange={(e) => block(Number(e.target.value))}>
          <option value="" disabled>段落格式</option>
          {[1, 2, 3, 4, 5, 6].map((n) => <option key={n} value={n}>标题 {n}</option>)}
          <option value="0">引用</option>
        </select>
      </label>
    </EditorMode>
    {value.length >= 400 && <progress ref={progress} className="fl-md-progress" aria-label="阅读进度" max={1} />}
    {find && <MarkdownFind field={field} value={value} open={find} onLive={live ? setMatches : undefined}
      jump={(at, end) => requestAnimationFrame(() => latest.current.jump(at, end))} commit={commit}
      close={() => { setFind(undefined); field.current?.focus({ preventScroll: true }) }} />}
    {notice && <span className="fl-draft-status" role="status">{notice}</span>}
    <WikiContext.Provider value={wiki}>
    <div className="fl-md-workspace" data-preview={preview} data-directory={showDirectory}>
      {showDirectory && <Outline ref={directoryPanel} className="fl-directory" headings={headings}
        current={headings.findIndex(h => h.line === section)} onJump={index => jump(headings[index]!.start)} />}
      <div className="fl-md-source" onKeyDownCapture={shortcut} onSelectCapture={() => { select(); updateSection() }}
        onBlurCapture={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setSelection(undefined) }}
        onInputCapture={() => { setSelection(undefined); setNotice('') }}
        onScrollCapture={(e) => { if (field.current && e.target === markdownScroller(field.current)) onScroll() }}>
        <HeadingContext.Provider value={targets}>
          <MarkdownLive drafts={drafts} slot={slot} field={field} value={value} enabled={live} check={check} readImage={actions.readImage} editTable={editTable} diaryActions={diaryActions} paragraphActions={paragraphActions}
            resize={resize} rows={rows} prose={prose} commit={commit} dropImage={dropImage} center={!!header.writing && center}
            focus={live && focus} matches={live && find ? matches : undefined}>
            {children}
          </MarkdownLive>
        </HeadingContext.Provider>
        {suggestions}
        {selection !== undefined && <div className="fl-md-selection" role="toolbar" aria-label="选中文字格式"
          style={{ top: selection.top, left: 'clamp(min(180px, 50%), ' + selection.x + 'px, max(50%, 100% - 180px))' }}
          onMouseDown={e => { if (!(e.target as Element).closest('dialog')) e.preventDefault() }}>
          {formatActions.filter(([id]) => extra || ['bold', 'italic', 'mark', 'code'].includes(id)).map(([id, name, left, right]) => {
            const pair = selectionPair(value, selection.start, selection.end, left, right)
            return <button type="button" key={id} title={keyTitle(name, keys[id])} aria-label={name}
              aria-pressed={pair.wrappedInside || pair.wrappedOutside}
              onClick={() => { tools.wrapSelection(left, right); setSelection(undefined) }}>{formatIcons[id]}</button>
          })}
          {inlineTools.buttons}
          <button type="button" aria-label="更多文字格式" aria-expanded={extra} title="更多文字格式" onClick={() => setExtra(!extra)}>•••</button>
          {extra && <><button type="button" aria-label="清除格式" title="清除格式 (Ctrl/⌘ + \)" onClick={clear}>
            <svg width="17" height="17" viewBox="0 0 18 18" stroke="currentColor" fill="none" strokeWidth="1.5" aria-hidden="true">
              <path d="M2 4h12M8 4 5 15M9 10l6 6m0-6-6 6"/>
            </svg>
          </button>
          <ShareFragment content={value.slice(selection.start, selection.end)} readImage={actions.readImage} label="选区分享为图片" compact /></>}
        </div>}
      </div>
      {preview && <div ref={rendered} className="fl-md-preview fl-memo-body" data-long={rows.length >= 160} role="region" aria-label="Markdown 实时预览"
        onLoadCapture={syncScroll}>
        {value.trim() ? <MarkdownPreview {...actions} rows={rows} content={value} onTaskToggle={check}
          resize={(...args) => resize(value, 0, ...args)} />
          : <span className="fl-draft-status">输入 Markdown，排版会显示在这里</span>}
      </div>}
    </div>
    </WikiContext.Provider>
  </>
}
