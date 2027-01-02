/** The same controls in the composer, diary and saved memo editor. */
import type * as React from 'react'
import { Fragment, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'

import type { EditorDrafts } from './editor-drafts.ts'
import { textareaHistory } from './editor-undo.ts'
import { keyTitle, markdownKeys } from './markdown-keys.ts'
import type { FormatTools } from './format-tools.ts'
import { defaultTools, directTools, menuPosition, menuWidth, toolbarLabels, toolbarOrder, toolbarPreference, type ToolbarTool } from './toolbar.ts'

export interface FormatToolsBarProps {
  tools: FormatTools
  field?: React.RefObject<HTMLTextAreaElement>
  drafts?: EditorDrafts
  imageSlot?: React.ReactNode
  table?: { onClick: () => void }
}

const desktopTools: ToolbarTool[] = ['tag', 'image', 'format', 'ul', 'ol', 'task', 'outdent', 'indent', 'mention', 'table', 'undo', 'redo']

function history(field: HTMLTextAreaElement | null | undefined, action: 'undo' | 'redo') {
  if (!field?.isConnected || field.readOnly || field.disabled) return
  field.focus({ preventScroll: true })
  if (field.ownerDocument.activeElement !== field) return
  const timeline = textareaHistory.get(field)
  if (timeline) timeline.move(action === 'redo')
  else field.ownerDocument.execCommand?.(action)
}

type Menu = 'format' | 'more'
const compactMedia = '(max-width: 720px), (pointer: coarse)'

export function FormatToolsBar({ tools, imageSlot, table, field, drafts }: FormatToolsBarProps): React.ReactElement {
  const [menu, setMenu] = useState<Menu>()
  const [layout, setLayout] = useState<{ width: number; touch: boolean }>()
  const keys = useMemo(() => markdownKeys(drafts), [drafts])
  const order = useMemo(() => toolbarOrder(drafts?.preference(toolbarPreference, defaultTools)), [drafts])
  const bar = useRef<HTMLSpanElement>(null)
  const more = useRef<HTMLButtonElement>(null)
  const aa = useRef<HTMLButtonElement>(null)
  const floating = useRef<HTMLSpanElement>(null)
  const keyboard = useRef(false)
  const returnToAa = useRef(false)
  const uid = useId()
  const all = (layout?.touch ? order : desktopTools).filter(id =>
    (id !== 'image' || imageSlot) && (id !== 'undo' && id !== 'redo' || field))
  const limit = layout ? directTools(layout.width, all.length, layout.touch ? 44 : 26) : all.length
  const extra = all.slice(limit)
  const nested = extra.includes('format')

  useLayoutEffect(() => {
    // Measure the containing row, since the toolbar itself shrinks after a
    // button moves into More. A narrow desktop window keeps the desktop order.
    const el = bar.current?.parentElement
    if (!el) return
    const media = window.matchMedia(compactMedia)
    const measure = () => {
      const style = getComputedStyle(el)
      const width = Math.floor(el.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight))
      const touch = media.matches
      // Twelve desktop icons with two dividers occupy 356px.
      if (!touch && width >= 356) return setLayout(undefined)
      setLayout(previous => previous?.width === width && previous.touch === touch ? previous : { width, touch })
    }
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    media.addEventListener('change', measure)
    measure()
    return () => { observer.disconnect(); media.removeEventListener('change', measure) }
  }, [])

  // A fixed layer outside the scrolling icon row, clamped to the *visible*
  // viewport. A popover anchored inside overflow-x:auto was clipped vertically.
  useLayoutEffect(() => {
    const panel = floating.current
    const trigger = menu === 'more' || nested ? more.current : aa.current
    if (!menu || !panel) return
    if (!trigger) { setMenu(undefined); return }
    const viewport = window.visualViewport
    const layout = () => {
      const anchor = trigger.getBoundingClientRect()
      const bounds = { left: viewport?.offsetLeft ?? 0, top: viewport?.offsetTop ?? 0,
        width: viewport?.width ?? window.innerWidth, height: viewport?.height ?? window.innerHeight }
      if (anchor.bottom < bounds.top || anchor.top > bounds.top + bounds.height) return setMenu(undefined)
      const button = panel.querySelector('button')
      panel.style.maxWidth = menuWidth(bounds.width - 16, panel.childElementCount, button?.offsetWidth ?? 44) + 'px'
      const size = { width: panel.offsetWidth, height: panel.scrollHeight + 2 }
      const { left, top, maxHeight } = menuPosition(anchor, size, bounds)
      Object.assign(panel.style, { left: left + 'px', top: top + 'px', maxHeight: maxHeight + 'px' })
    }
    layout()
    if (keyboard.current) {
      const first = returnToAa.current && menu === 'more' ? aa.current : panel.querySelector<HTMLButtonElement>('button:enabled')
      first?.focus({ preventScroll: true })
    }
    returnToAa.current = false
    const outside = (event: Event) => {
      const target = event.target as Node
      if (!panel.contains(target) && !trigger.contains(target)) setMenu(undefined)
    }
    const dismiss = (event: KeyboardEvent) => {
      if (event.isComposing || event.keyCode === 229) return
      if (event.key !== 'Escape') {
        if (event.target === field?.current) setMenu(undefined)
        return
      }
      event.preventDefault()
      event.stopPropagation()
      if (menu === 'format' && nested) {
        returnToAa.current = true
        setMenu('more')
        return
      }
      setMenu(undefined)
      if (panel.contains(document.activeElement)) trigger.focus({ preventScroll: true })
    }
    const observer = new ResizeObserver(layout)
    observer.observe(trigger)
    observer.observe(panel)
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('focusin', outside, true)
    document.addEventListener('keydown', dismiss, true)
    viewport?.addEventListener('resize', layout)
    viewport?.addEventListener('scroll', layout)
    window.addEventListener('scroll', layout, true)
    return () => {
      observer.disconnect()
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('focusin', outside, true)
      document.removeEventListener('keydown', dismiss, true)
      viewport?.removeEventListener('resize', layout)
      viewport?.removeEventListener('scroll', layout)
      window.removeEventListener('scroll', layout, true)
    }
  }, [menu, limit, nested, field])

  const toggle = (which: Menu, event: React.MouseEvent) => {
    keyboard.current = event.detail === 0 && document.activeElement === event.currentTarget
    setMenu(current => current === which ? undefined : which)
  }
  const navigate = (event: React.KeyboardEvent<HTMLSpanElement>) => {
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return
    const group = event.currentTarget
    const choices = [...group.querySelectorAll<HTMLButtonElement>('button:enabled')].filter(el => el.offsetWidth)
    const index = choices.indexOf(event.target as HTMLButtonElement)
    if (index < 0) return
    const step = event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 1
    const dest = event.key === 'Home' ? 0 : event.key === 'End' ? choices.length - 1 : (index + step + choices.length) % choices.length
    event.preventDefault()
    choices[dest]?.focus()
  }
  const action = (id: ToolbarTool) => {
    const label = toolbarLabels[id]
    switch (id) {
      case 'image': return imageSlot
      case 'format': return <span className="fl-aa-wrap">
        <button type="button" ref={aa} className="fl-tool fl-tool-text" title={label} aria-label={label}
          aria-expanded={menu === 'format'} aria-controls={menu === 'format' ? uid + '-aa' : undefined}
          onClick={e => toggle('format', e)}>Aa</button>
      </span>
      case 'tag': return <button type="button" className="fl-tool" title={label} aria-label={label} onClick={() => tools.insertTagStart()}>#</button>
      case 'mention': return <button type="button" className="fl-tool" title={label} aria-label={label}
        onClick={() => tools.insertTemplate('@', 1)}>@</button>
      case 'undo':
      case 'redo': return <button type="button" className="fl-tool" title={label} aria-label={label}
        onClick={() => history(field?.current, id)}>
        <svg viewBox="0 0 18 18" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.55"
          strokeLinecap="round" strokeLinejoin="round">
          <path d="M6.5 3 3 6.5 6.5 10M3 6.5h8a4 4 0 1 1 0 8H7" transform={id === 'redo' ? 'translate(18 0) scale(-1 1)' : undefined}/>
        </svg>
      </button>
      case 'indent':
      case 'outdent': return <button type="button" className="fl-tool fl-indent" aria-label={label}
        title={label + (id === 'outdent' ? ' (Shift+Tab)' : ' (Tab)')} onClick={() => tools.indent(id === 'outdent')}>
        <svg viewBox="0 0 18 18" width="17" height="17" aria-hidden="true"
          fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
          <path d="M2 3h14M9 7h7M9 11h7M2 15h14" />
          <path d={id === 'outdent' ? 'M5 6 2 9l3 3' : 'M2 6l3 3-3 3'} />
        </svg>
      </button>
      case 'ul':
      case 'ol':
      case 'task': return <button type="button" className="fl-tool" title={label} aria-label={label} onClick={() => tools.toggleList(id)}>
        <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true" fill="none" stroke="currentColor"
          strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
          {id === 'task' ? <><rect x="2.5" y="2.5" width="11" height="11" rx="2" /><path d="m5.2 8.2 2 2 3.6-4.4"/></>
            : <><path d="M6.5 4h7M6.5 8h7M6.5 12h7" />
              {id === 'ul' ? <path d="M3 4h.05M3 8h.05M3 12h.05" strokeWidth="2.2"/>
                : <g fill="currentColor" stroke="none" fontSize="5.4"><text x="1" y="5.5">1.</text><text x="1" y="10">2.</text><text x="1" y="14.5">3.</text></g>}
            </>}
        </svg>
      </button>
      case 'table': return <button type="button" className="fl-tool" title={table ? '插入或编辑表格' : '插入表格'}
        aria-label={table ? '插入或编辑表格' : '插入表格'} onClick={() => {
          if (table) table.onClick()
          else tools.insertTemplate('| 列一 | 列二 |\n| --- | --- |\n|  |  |', 4)
        }}>
        <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true" fill="none" stroke="currentColor">
          <rect x="2" y="2" width="12" height="12" rx="1.5" strokeWidth="1.4" />
          <path d="M2 6.5h12M2 10.5h12M6.5 2v12M10.5 2v12" strokeWidth="1.2" />
        </svg>
      </button>
    }
  }
  return <>
    <span ref={bar} className="fl-composer-tools" role="group" aria-label="编辑工具" onKeyDown={navigate}>
      {all.slice(0, limit).map(id => <Fragment key={id}>
        {!layout && (id === 'format' || id === 'undo') && <span className="fl-tool-divider" aria-hidden="true" />}
        {action(id)}
      </Fragment>)}
      {extra.length > 0 && <button type="button" ref={more} title="更多工具" aria-label="更多工具" className="fl-tool"
        aria-expanded={menu === 'more'} aria-controls={uid + '-more'} onClick={e => toggle('more', e)}>
        <svg aria-hidden="true" width="18" height="18" viewBox="0 0 18 18" fill="currentColor">
          <circle cx="4" cy="9" r="1.45"/><circle cx="9" cy="9" r="1.45"/><circle cx="14" cy="9" r="1.45"/>
        </svg>
      </button>}
    </span>
    {extra.length > 0 && <span id={uid + '-more'} className="fl-extra-tools" role="group" aria-label="更多编辑工具"
      ref={menu === 'more' ? floating : undefined} hidden={menu !== 'more'} onKeyDown={navigate}
      onClick={event => {
        if ((event.target as Element).closest('button:not([aria-label="文字格式"])')) setMenu(undefined)
      }}>
      {extra.map(id => <Fragment key={id}>{action(id)}</Fragment>)}
    </span>}
    {menu === 'format' && <span id={uid + '-aa'} className="fl-aa-menu" ref={floating} role="group"
      aria-label="文字格式选项" onKeyDown={navigate} onClick={() => setMenu(undefined)}>
      <button type="button" className="fl-aa-option" aria-label="加粗" title={keyTitle('加粗', keys.bold)}
        onClick={() => tools.wrapSelection('**', '**')}><strong>B</strong></button>
      <button type="button" className="fl-aa-option" aria-label="下划线" title={keyTitle('下划线', keys.underline)}
        onClick={() => tools.wrapSelection('<u>', '</u>')}><span className="fl-aa-u">U</span></button>
      <button type="button" className="fl-aa-option" aria-label="高亮" title={keyTitle('高亮', keys.mark)}
        onClick={() => tools.wrapSelection('==', '==')}><span className="fl-aa-hl">H</span></button>
      <button type="button" className="fl-aa-option" aria-label="行内公式" title={keyTitle('行内公式', keys.math)}
        onClick={() => tools.wrapSelection('$', '$')}>∑</button>
      <button type="button" className="fl-aa-option" aria-label="插入脚注" title="插入脚注"
        onClick={() => tools.insertFootnote()}>[¹]</button>
    </span>}
  </>
}
