import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ComponentProps, KeyboardEvent, ReactNode, RefObject } from 'react'
import { findAddress, headingLabel, nodeRef, wikiParagraphs, type Memo } from '@flomo/core'
import { diaryLine, referencesTo } from './journal.ts'
import type { Bookmark } from './diary-review.ts'
import { EditorCommands, type Command } from './EditorCommands.tsx'
import { commands, snippets } from './slash-commands.ts'
import { tidyMarkdown } from './smart-edit.ts'
import { EditorMode } from './EditorMode.tsx'
import { headingTargets } from './markdown-anchors.ts'
import { HeadingContext, MarkdownBody, WikiContext } from './MarkdownBody.tsx'
import { MarkdownLive, markdownScroller } from './MarkdownLive.tsx'
import { ImageSizeContext } from './ImageSize.tsx'
import { resizeImage } from './image-size.ts'
import type { ImageChange } from './image-size.ts'
import type { EditorDrafts } from './editor-drafts.ts'
import type { MarkdownBodyProps } from './MarkdownBody.tsx'
import type { DiaryNavigation } from './DiaryTools.tsx'
import type { FormatTools } from './format-tools.ts'
import { clearFormatting, continueListOnEnter, selectionPair } from './format-tools.ts'
import { markdownBlock, markdownIndex, markdownTask } from './markdown-edit.ts'
import { formatActions, keyTitle, markdownKeys } from './markdown-keys.ts'
import { ShareFragment } from './ShareFragment.tsx'
import { GalleryTool } from './GalleryTool.tsx'
import { hasGalleryGroup } from './gallery-edit.ts'
import { MarkdownFind } from './MarkdownFind.tsx'
import { updateRows } from './markdown-document.ts'
import type { LiveRow } from './markdown-live.ts'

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
  const live = inline && !preview
  const [selection, setSelection] = useState<{ top: number; x: number; start: number; end: number }>()
  const selectingIme = useRef(false)
  const [notice, setNotice] = useState('')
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
  const paragraphActions = memoId ? (line: number) => {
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
  const previous = useRef<{ value: string; rows: LiveRow[] }>()
  const rows = useMemo(() => updateRows(value, previous.current, field.current?.selectionEnd), [value, field])
  useLayoutEffect(() => { previous.current = { value, rows } }, [rows, value])
  const gallery = useMemo(() => value.includes('![') && hasGalleryGroup(rows), [rows, value])
  const location = useMemo(() => target ? markdownIndex(value, target).location : undefined, [value, target])
  const headings = useMemo(() => rows.flatMap(r => {
    const h = /^ {0,3}(#{1,6})[ \t]+(.+)/.exec(r.source)
    return h ? [{ title: headingLabel(h[2]!.replace(/\s+#+\s*$/, '')), level: h[1]!.length, start: r.start, line: r.line }] : []
  }), [rows])
  const [directory, setDirectory] = useState(() => drafts?.preference('md-directory', true) ?? true)
  const [section, setSection] = useState(0)
  const directoryPanel = useRef<HTMLElement>(null)
  const [find, setFind] = useState<{ replace: boolean; initial: string }>()
  const search = (replace: boolean) => {
    const el = field.current
    const initial = el?.value.slice(el.selectionStart, el.selectionEnd) ?? ''
    setFind({ replace, initial: initial.includes('\n') ? '' : initial })
    setSelection(undefined)
  }
  const showDirectory = live && directory && !header.writing && headings.length >= 2
  const track = () => {
    const el = field.current
    if (!el || !showDirectory) return
    const panel = markdownScroller(el)
    const top = panel.getBoundingClientRect().top + 5
    const nodes = panel.children
    // Rows are laid out in document order. Skip the trailing hidden textarea
    // and floating menu, which need not be below the last rendered row.
    let high = nodes.length - 1
    while (high >= 0 && nodes[high]!.matches('.fl-block-menu, .fl-md-clip[data-active=false]')) high--
    let low = 0
    while (low < high) {
      const mid = Math.floor((low + high) / 2)
      if (nodes[mid]!.getBoundingClientRect().bottom <= top) low = mid + 1
      else high = mid
    }
    const line = Number(nodes[low]?.getAttribute('data-line') ?? 0)
    let sectionIndex = headings.length - 1
    while (sectionIndex > 0 && headings[sectionIndex]!.line > line) sectionIndex--
    setSection(headings[sectionIndex]!.line)
  }
  useLayoutEffect(() => { track() }, [showDirectory, headings.length])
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
    markdownScroller(el).scrollIntoView({ block: 'nearest' })
    setNotice('')
  }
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
  useLayoutEffect(() => { syncScroll() }, [value, live, preview, header.writing, center])
  useLayoutEffect(() => {
    const el = field.current
    const parent = el?.closest<HTMLElement>('.fl-md-source')
    const menu = parent?.querySelector<HTMLElement>('.fl-slash')
    if (!el || !menu || !parent) return
    const viewport = window.visualViewport
    const place = (event?: Event) => {
      if (event?.target === menu) return
      const top = el.getBoundingClientRect().top + lineBox(el, el.selectionStart).top - el.scrollTop
      const upper = viewport?.offsetTop ?? 0
      const above = top - upper - 12
      const below = upper + (viewport?.height ?? window.innerHeight) - top - 38
      const flip = below < Math.min(240, menu.scrollHeight) && above > below
      const room = Math.max(84, flip ? above : below)
      // Seven full command rows plus menu padding and borders.
      menu.style.maxHeight = Math.min(290, room) + 'px'
      menu.style.top = top - parent.getBoundingClientRect().top + (flip ? -menu.offsetHeight - 8 : 28) + 'px'
    }
    place()
    window.addEventListener('scroll', place, true)
    viewport?.addEventListener('resize', place)
    return () => {
      window.removeEventListener('scroll', place, true)
      viewport?.removeEventListener('resize', place)
    }
  }, [suggestions, live, preview, field])
  useLayoutEffect(() => {
    if (!field.current || live) return
    const el = field.current
    const resize = () => {
      const scroll = el.scrollTop
      el.style.height = 'auto'
      el.style.height = 'calc(' + el.scrollHeight + 'px + var(--flomo-source-room, 0px))'
      el.scrollTop = scroll
      syncScroll()
    }
    resize()
    let width = el.clientWidth
    const observer = new ResizeObserver(() => {
      if (el.clientWidth !== width) { width = el.clientWidth; resize() }
    })
    observer.observe(el)
    return () => observer.disconnect()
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
      { name: '整理中文排版', hint: scope, terms: '中英文 空格 标点', run: tidy('chinese') },
      { name: '压缩连续空行', hint: scope, run: tidy('blank') },
      { name: '清理跟踪参数和零宽空格', hint: scope, terms: '粘贴 网址 链接', run: tidy('clean') },
      { name: '清除文字格式', hint: 'Ctrl/⌘ + \\', terms: '清除格式', run: clear },
      { name: '插入或编辑表格', hint: '/table', run: openTable },
      ...(pickImage ? [{ name: '插入图片', hint: '/image', run: pickImage }] : []),
      { name: '查找本篇', hint: 'Ctrl/⌘ + F', run: () => search(false) },
      { name: '查找与替换', hint: 'Ctrl/⌘ + H', run: () => search(true) },
      ...snippets(drafts).map(s => ({ name: s.name + '　/' + s.key, hint: '自定义', run: () => {
        const offset = s.text.indexOf('{光标}')
        tools.insertTemplate(s.text.replace('{光标}', ''), offset < 0 ? s.text.length : offset)
      } })),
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
    {palette && <EditorCommands actions={actionsForPalette()} drafts={drafts} close={action => {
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
      {live && value.split('\n').length > 5 && <button type="button" aria-pressed={focus} title="淡化当前段落以外的内容"
        onMouseDown={e => e.preventDefault()} onClick={() => {
          setFocus(!focus)
          void drafts?.savePreference('focus', !focus)
          field.current?.focus({ preventScroll: true })
        }}>专注</button>}
      {value && <button type="button" title="查找与替换 (Ctrl+F)" aria-label="查找本篇" onClick={() => search(false)}>
        <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
          <circle cx="6.5" cy="6.5" r="5"/><path d="m10 10 4.5 4.5"/>
        </svg>
      </button>}
      {live && headings.length >= 2 && !header.writing && <button type="button" className="fl-directory-toggle"
        aria-pressed={directory} title="固定或收起侧边目录" onClick={() => {
          setDirectory(!directory)
          void drafts?.savePreference('md-directory', !directory)
        }}>侧栏</button>}
      {headings.length > 0 && <label className="fl-md-choice">
        <svg width="16" height="16" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
          <path d="M2 4h2m2 0h10M2 9h2m2 0h10M2 14h2m2 0h10" />
        </svg>
        目录
        <select aria-label="跳转到标题" value="" onChange={(e) => jump(Number(e.target.value))}>
          <option value="" disabled>跳转到标题</option>
          {headings.map((h) => <option key={h.start} value={h.start}>{'　'.repeat(h.level - 1)}{h.title.slice(0, 80)}</option>)}
        </select>
      </label>}
      {gallery && <GalleryTool field={field} rows={rows} value={value} readImage={actions.readImage} commit={commit} />}
      <label className="fl-md-choice" title="标题或引用">
        <strong>H</strong>⌄
        <select aria-label="标题或引用" value="" onChange={(e) => block(Number(e.target.value))}>
          <option value="" disabled>段落格式</option>
          {[1, 2, 3, 4, 5, 6].map((n) => <option key={n} value={n}>标题 {n}</option>)}
          <option value="0">引用</option>
        </select>
      </label>
      <button type="button" className="fl-md-eye" title={live ? '关闭原位预览，查看完整源码' : '开启原位预览，仅展开正在编辑的标记'}
        aria-label="原位预览" aria-pressed={live} onMouseDown={(e) => e.preventDefault()}
        onClick={() => {
          setPreview(false)
          setInline(!live)
          void drafts?.savePreference('markdown-live', !live)
          field.current?.focus({ preventScroll: true })
        }}>
        <svg width="17" height="17" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.55" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M2.5 4h8m-8 5h5m-5 5h3m3 2.5 1-3.5L16 6.5l2.5 2.5-6.5 6.5-3.5 1ZM14 8.5l2.5 2.5"/>
        </svg>
      </button>
      <button type="button" className="fl-md-eye" title="分栏实时预览" aria-label="实时预览" aria-pressed={preview}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => { setPreview(!preview); field.current?.focus({ preventScroll: true }) }}>
        <svg width="17" height="17" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.55" aria-hidden="true">
          <path d="M1.5 10Q10-3 18.5 10Q10 23 1.5 10Z"/><circle cx="10" cy="10" r="2.8"/>
        </svg>
      </button>
    </EditorMode>
    {value.length >= 400 && <progress ref={progress} className="fl-md-progress" aria-label="阅读进度" max={1} />}
    {find && <MarkdownFind value={value} {...find} jump={jump} commit={commit}
      close={() => { setFind(undefined); field.current?.focus({ preventScroll: true }) }} />}
    {notice && <span className="fl-draft-status" role="status">{notice}</span>}
    <WikiContext.Provider value={{ memos: memos ?? [], memoId, open: actions.onLinkClick }}>
    <div className="fl-md-workspace" data-preview={preview} data-directory={showDirectory}>
      {showDirectory && <nav ref={directoryPanel} className="fl-directory" aria-label="章节目录">
        {headings.map(h => <button type="button" key={h.line} title={h.title} aria-current={section === h.line}
          style={{ paddingLeft: 8 + (h.level - 1) * 10 }} onClick={() => jump(h.start)}>{h.title.slice(0, 80)}</button>)}
      </nav>}
      <div className="fl-md-source" onKeyDownCapture={shortcut} onSelectCapture={select}
        onBlurCapture={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setSelection(undefined) }}
        onInputCapture={() => { setSelection(undefined); setNotice('') }}
        onScrollCapture={(e) => { if (field.current && e.target === markdownScroller(field.current)) { select(); syncScroll(); track() } }}>
        <HeadingContext.Provider value={targets}>
          <MarkdownLive field={field} value={value} enabled={live} check={check} readImage={actions.readImage} editTable={editTable} diaryActions={diaryActions} paragraphActions={paragraphActions}
            resize={resize} rows={rows} commit={commit} dropImage={dropImage} center={!!header.writing && center}
            focus={live && focus}>
            {children}
          </MarkdownLive>
        </HeadingContext.Provider>
        {suggestions}
        {selection !== undefined && <div className="fl-md-selection" role="toolbar" aria-label="选中文字格式"
          style={{ top: selection.top, left: 'clamp(min(180px, 50%), ' + selection.x + 'px, max(50%, 100% - 180px))' }}
          onMouseDown={e => { if (!(e.target as Element).closest('dialog')) e.preventDefault() }}>
          {formatActions.filter(([id]) => id !== 'sup' && id !== 'sub').map(([id, name, left, right]) => {
            const pair = selectionPair(value, selection.start, selection.end, left, right)
            return <button type="button" key={id} title={keyTitle(name, keys[id])} aria-label={name}
              aria-pressed={pair.wrappedInside || pair.wrappedOutside}
              onClick={() => { tools.wrapSelection(left, right); setSelection(undefined) }}>{formatIcons[id]}</button>
          })}
          <button type="button" aria-label="清除格式" title="清除格式 (Ctrl/⌘ + \)" onClick={clear}>
            <svg width="17" height="17" viewBox="0 0 18 18" stroke="currentColor" fill="none" strokeWidth="1.5" aria-hidden="true">
              <path d="M2 4h12M8 4 5 15M9 10l6 6m0-6-6 6"/>
            </svg>
          </button>
          <ShareFragment content={value.slice(selection.start, selection.end)} readImage={actions.readImage} label="选区分享为图片" compact />
        </div>}
      </div>
      {preview && <div ref={rendered} className="fl-md-preview fl-memo-body" role="region" aria-label="Markdown 实时预览"
        onLoadCapture={syncScroll}>
        {value.trim() ? <ImageSizeContext.Provider value={(...args) => resize(value, 0, ...args)}>
          <MarkdownBody {...actions} content={value} onTaskToggle={check} />
        </ImageSizeContext.Provider>
          : <span className="fl-draft-status">输入 Markdown，排版会显示在这里</span>}
      </div>}
    </div>
    </WikiContext.Provider>
  </>
}
