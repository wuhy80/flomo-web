/**
 * The format toolbar's buttons: flomo's row, `#` image | Aa lists task table,
 * with the Aa menu's open state kept locally.
 *
 * @module @flomo/ui/FormatTools
 */

import type * as React from 'react'
import { useEffect, useRef, useState } from 'react'

import type { EditorDrafts } from './editor-drafts.ts'
import { keyTitle, markdownKeys } from './markdown-keys.ts'
import type { FormatTools } from './format-tools.ts'

/** Props of {@link FormatToolsBar}: the bound transforms and an optional image slot. */
export interface FormatToolsBarProps {
  tools: FormatTools
  drafts?: EditorDrafts
  /** Rendered between the tag and divider — the composer parks its image picker there. */
  imageSlot?: React.ReactNode
  /**
   * The table button's host-driven action: a grid dialog opens whether the
   * caret sits in a table (edit it) or in open air (a fresh 2×2 one). Absent,
   * the button falls back to writing the plain 2-column skeleton text.
   */
  table?: { onClick: () => void }
}

/**
 * The button row: `#` image | Aa lists task @ table, flomo's arrangement.
 * @param props - the bound transforms, an optional image slot and table action.
 * @returns the toolbar element.
 */
export function FormatToolsBar({ tools, imageSlot, table, drafts }: FormatToolsBarProps): React.ReactElement {
  const [aaOpen, setAaOpen] = useState(false)
  const keys = markdownKeys(drafts)
  const aaWrap = useRef<HTMLSpanElement>(null)

  // The Aa menu closes on any click outside its anchor.
  useEffect(() => {
    if (!aaOpen) return undefined
    const close = (event: PointerEvent) => {
      if (aaWrap.current && !aaWrap.current.contains(event.target as Node)) {
        setAaOpen(false)
      }
    }
    document.addEventListener('pointerdown', close)
    return () => document.removeEventListener('pointerdown', close)
  }, [aaOpen])

  const applyFormat = (kind: 'bold' | 'underline' | 'mark'): void => {
    if (kind === 'bold') tools.wrapSelection('**', '**')
    else if (kind === 'underline') tools.wrapSelection('<u>', '</u>')
    else tools.wrapSelection('==', '==')
    setAaOpen(false)
  }

  return (
    <span className="fl-composer-tools">
      <button type="button" className="fl-tool" title="插入标签" onClick={() => tools.insertTagStart()}>
        #
      </button>
      {imageSlot}
      <span className="fl-tool-divider" aria-hidden="true" />
      <span className="fl-aa-wrap" ref={aaWrap}>
        <button
          type="button"
          className="fl-tool fl-tool-text"
          title="文字格式"
          aria-expanded={aaOpen}
          onClick={() => setAaOpen((open) => !open)}
        >
          Aa
        </button>
        {aaOpen ? (
          <span className="fl-aa-menu">
            <button type="button" className="fl-aa-option" title={keyTitle('加粗', keys.bold)} onClick={() => applyFormat('bold')}>
              <strong>B</strong>
            </button>
            <button type="button" className="fl-aa-option" title={keyTitle('下划线', keys.underline)} onClick={() => applyFormat('underline')}>
              <span className="fl-aa-u">U</span>
            </button>
            <button type="button" className="fl-aa-option" title={keyTitle('高亮', keys.mark)} onClick={() => applyFormat('mark')}>
              <span className="fl-aa-hl">H</span>
            </button>
            <button type="button" className="fl-aa-option" aria-label="行内公式" title={keyTitle('行内公式', keys.math)}
              onClick={() => { tools.wrapSelection('$', '$'); setAaOpen(false) }}>∑</button>
            <button type="button" className="fl-aa-option" aria-label="插入脚注" title="插入脚注"
              onClick={() => { tools.insertFootnote(); setAaOpen(false) }}>[¹]</button>
          </span>
        ) : null}
      </span>
      <button type="button" className="fl-tool" title="无序列表" onClick={() => tools.toggleList('ul')}>
        <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">
          <g fill="currentColor">
            <circle cx="3" cy="4" r="1.1" />
            <circle cx="3" cy="8" r="1.1" />
            <circle cx="3" cy="12" r="1.1" />
          </g>
          <path
            d="M6.5 4h7M6.5 8h7M6.5 12h7"
            stroke="currentColor"
            strokeWidth="1.4"
            strokeLinecap="round"
          />
        </svg>
      </button>
      <button type="button" className="fl-tool" title="有序列表" onClick={() => tools.toggleList('ol')}>
        <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">
          <text x="1" y="5.6" fontSize="5.4" fill="currentColor" fontFamily="inherit">
            1.
          </text>
          <text x="1" y="10.6" fontSize="5.4" fill="currentColor" fontFamily="inherit">
            2.
          </text>
          <text x="1" y="15.6" fontSize="5.4" fill="currentColor" fontFamily="inherit">
            3.
          </text>
          <path
            d="M7.5 4h7M7.5 8.5h7M7.5 13h7"
            stroke="currentColor"
            strokeWidth="1.4"
            strokeLinecap="round"
          />
        </svg>
      </button>
      <button type="button" className="fl-tool" title="任务清单" onClick={() => tools.toggleList('task')}>
        <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">
          <rect
            x="2.5"
            y="2.5"
            width="11"
            height="11"
            rx="2"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.4"
          />
          <path
            d="m5.2 8.2 2 2 3.6-4.4"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </button>
      {[true, false].map((outdent) => (
        <button
          type="button"
          key={String(outdent)}
          className="fl-tool fl-indent"
          title={outdent ? '减少缩进 (Shift+Tab)' : '增加缩进 (Tab)'}
          aria-label={outdent ? '减少缩进' : '增加缩进'}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => tools.indent(outdent)}
        >
          <svg viewBox="0 0 18 18" width="17" height="17" aria-hidden="true"
            fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
            <path d="M2 3h14M9 7h7M9 11h7M2 15h14" />
            <path d={outdent ? 'M5 6 2 9l3 3' : 'M2 6l3 3-3 3'} />
          </svg>
        </button>
      ))}
      <button
        type="button"
        className="fl-tool"
        title="引用 MEMO"
        onClick={() => tools.insertTemplate('@', 1)}
      >
        @
      </button>
      <button
        type="button"
        className="fl-tool"
        title={table !== undefined ? '插入或编辑表格' : '插入表格'}
        aria-label={table !== undefined ? '插入或编辑表格' : '插入表格'}
        onClick={() => {
          if (table !== undefined) table.onClick()
          else tools.insertTemplate('| 列一 | 列二 |\n| --- | --- |\n|  |  |', 4)
        }}
      >
        <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">
          <rect
            x="2"
            y="2"
            width="12"
            height="12"
            rx="1.5"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.4"
          />
          <path d="M2 6.5h12M2 10.5h12M6.5 2v12M10.5 2v12" stroke="currentColor" strokeWidth="1.2" />
        </svg>
      </button>
    </span>
  )
}
