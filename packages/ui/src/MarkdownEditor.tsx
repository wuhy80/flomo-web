import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ComponentProps, KeyboardEvent, ReactNode, RefObject } from 'react'
import { EditorMode } from './EditorMode.tsx'
import { MarkdownBody } from './MarkdownBody.tsx'
import type { MarkdownBodyProps } from './MarkdownBody.tsx'
import type { DiaryNavigation } from './DiaryTools.tsx'
import type { FormatTools } from './format-tools.ts'
import { markdownBlock, markdownIndex, markdownTask } from './markdown-edit.ts'

interface Props extends Pick<MarkdownBodyProps, 'readImage' | 'onTagClick' | 'onLinkClick' | 'onMemoOpen'> {
  header: ComponentProps<typeof EditorMode>
  field: RefObject<HTMLTextAreaElement>
  value: string
  tools: FormatTools
  commit: (text: string, caret: number, end?: number) => void
  navigation?: DiaryNavigation
  children: ReactNode
}

const formats = [
  ['加粗', '**', '**', <b>B</b>],
  ['斜体', '*', '*', <i>I</i>],
  ['下划线', '<u>', '</u>', <u>U</u>],
  ['删除线', '~~', '~~', <s>S</s>],
  ['高亮', '==', '==', <mark className="fl-md-mark">H</mark>],
  ['行内代码', '`', '`', <code>&lt;/&gt;</code>],
] as const

/** Measure wrapped lines only for explicit selection and navigation gestures. */
function linePosition(el: HTMLTextAreaElement, at: number) {
  const style = getComputedStyle(el)
  const mirror = document.createElement('div')
  Object.assign(mirror.style, {
    position: 'fixed', left: '0', top: '0', visibility: 'hidden', pointerEvents: 'none',
    width: el.clientWidth + 'px', boxSizing: 'border-box', font: style.font, padding: style.padding,
    lineHeight: style.lineHeight, letterSpacing: style.letterSpacing, tabSize: style.tabSize,
    whiteSpace: 'pre-wrap', overflowWrap: 'break-word', wordBreak: style.wordBreak,
  })
  const marker = document.createElement('span')
  marker.textContent = el.value[at] === '\n' ? '\u200b' : el.value[at] || '\u200b'
  mirror.append(el.value.slice(0, at), marker)
  document.body.append(mirror)
  const top = marker.offsetTop
  mirror.remove()
  return top
}

export function MarkdownEditor({ header, field, value, tools, commit, navigation, children, ...actions }: Props) {
  const [preview, setPreview] = useState(false)
  const [selection, setSelection] = useState<number>()
  const [notice, setNotice] = useState('')
  const rendered = useRef<HTMLDivElement>(null)
  const target = navigation?.target
  const { headings, location } = useMemo(() => markdownIndex(value, target), [value, target])

  const jump = (start: number) => {
    const el = field.current
    if (!el) return
    el.focus({ preventScroll: true })
    el.setSelectionRange(start, start)
    el.scrollTop = Math.max(0, linePosition(el, start) - 36)
    el.scrollIntoView({ block: 'nearest' })
    setNotice('')
  }
  useEffect(() => {
    if (!target) return
    if (location === undefined) setNotice('原条目已修改或移除，已打开当天日记。')
    else jump(location)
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
    if (event.altKey && /^[1-6]$/.test(key)) {
      event.preventDefault()
      if (!event.repeat) block(Number(key))
    } else if (!event.altKey) {
      const pair = !event.shiftKey && key === 'i' ? '*' : event.shiftKey && key === 'x' ? '~~'
        : !event.shiftKey && key === 'e' ? '`' : null
      if (!pair) return
      event.preventDefault()
      if (!event.repeat) tools.wrapSelection(pair, pair)
    }
  }
  const syncScroll = () => {
    const el = field.current
    const view = rendered.current
    if (!el || !view) return
    const length = el.scrollHeight - el.clientHeight
    if (length > 0) view.scrollTop = el.scrollTop / length * (view.scrollHeight - view.clientHeight)
  }
  useLayoutEffect(() => {
    if (!field.current) return
    const el = field.current
    const resize = () => {
      const scroll = el.scrollTop
      el.style.height = 'auto'
      el.style.height = el.scrollHeight + 'px'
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
  }, [preview, field, value, header.writing])
  const select = () => {
    const el = field.current
    if (!el || el.selectionStart === el.selectionEnd || document.activeElement !== el) return setSelection(undefined)
    const text = el.value.slice(el.selectionStart, el.selectionEnd)
    if (!text.trim() || text.includes('\n')) return setSelection(undefined)
    const y = linePosition(el, el.selectionStart) - el.scrollTop
    setSelection(y < -22 || y > el.clientHeight ? undefined : y > 42 ? y - 42 : y + 27)
  }
  useEffect(() => {
    // Touch handles and programmatic selection changes can fire a native
    // select event without a matching mouseup or keyboard event.
    const el = field.current
    if (!el) return
    el.addEventListener('select', select)
    return () => el.removeEventListener('select', select)
  }, [field])
  return <>
    <EditorMode {...header}>
      {headings.length > 0 && <label className="fl-md-choice">
        <svg width="16" height="16" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
          <path d="M2 4h2m2 0h10M2 9h2m2 0h10M2 14h2m2 0h10" />
        </svg>
        目录
        <select aria-label="跳转到标题" value="" onChange={(e) => jump(Number(e.target.value))}>
          <option value="" disabled>跳转到标题</option>
          {headings.map((h) => <option key={h.start} value={h.start}>{'　'.repeat(h.level - 1)}{h.title}</option>)}
        </select>
      </label>}
      <label className="fl-md-choice" title="标题或引用">
        <strong>H</strong>⌄
        <select aria-label="标题或引用" value="" onChange={(e) => block(Number(e.target.value))}>
          <option value="" disabled>段落格式</option>
          {[1, 2, 3, 4, 5, 6].map((n) => <option key={n} value={n}>标题 {n}</option>)}
          <option value="0">引用</option>
        </select>
      </label>
      <button type="button" className="fl-md-eye" title="实时预览" aria-label="实时预览" aria-pressed={preview}
        onClick={() => { setPreview(!preview); field.current?.focus({ preventScroll: true }) }}>
        <svg width="17" height="17" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.55" aria-hidden="true">
          <path d="M1.5 10Q10-3 18.5 10Q10 23 1.5 10Z"/><circle cx="10" cy="10" r="2.8"/>
        </svg>
      </button>
    </EditorMode>
    {notice && <span className="fl-draft-status" role="status">{notice}</span>}
    <div className="fl-md-workspace" data-preview={preview}>
      <div className="fl-md-source" onKeyDownCapture={shortcut} onSelectCapture={select}
        onBlurCapture={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setSelection(undefined) }}
        onInputCapture={() => { setSelection(undefined); setNotice('') }}
        onScrollCapture={(e) => { if (e.target === field.current) { select(); syncScroll() } }}>
        {children}
        {selection !== undefined && <div className="fl-md-selection" role="toolbar" aria-label="选中文字格式"
          style={{ top: selection }} onMouseDown={(e) => e.preventDefault()}>
          {formats.map(([name, left, right, icon]) => <button type="button" key={name} title={name} aria-label={name}
            onClick={() => { tools.wrapSelection(left, right); setSelection(undefined) }}>{icon}</button>)}
        </div>}
      </div>
      {preview && <div ref={rendered} className="fl-md-preview fl-memo-body" role="region" aria-label="Markdown 实时预览"
        onLoadCapture={syncScroll}>
        {value.trim() ? <MarkdownBody {...actions} content={value} onTaskToggle={(line) => {
          const el = field.current
          const next = markdownTask(value, line)
          if (el && next) commit(next, el.selectionStart, el.selectionEnd)
        }} /> : <span className="fl-draft-status">输入 Markdown，排版会显示在这里</span>}
      </div>}
    </div>
  </>
}
