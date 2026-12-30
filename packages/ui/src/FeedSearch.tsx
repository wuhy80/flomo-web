import { useEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'

type Input = RefObject<HTMLInputElement>

export function SearchHelp({ input, change }: { input: Input; change: (text: string) => void }) {
  const [open, setOpen] = useState(false)
  const help = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!open) return
    const outside = (e: Event) => {
      if (!help.current?.contains(e.target as Node)) setOpen(false)
    }
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      setOpen(false)
      trigger.current?.focus()
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('focusin', outside)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('focusin', outside)
      document.removeEventListener('keydown', escape)
    }
  }, [open])
  const insert = (filter: string) => {
    const current = input.current?.value.trim() ?? ''
    // Filter all OR branches, not just the last alternative.
    const group = /\bOR\b|\|/i.test(current) ? '(' + current + ')' : current
    change(group ? group + ' ' + filter : filter)
    input.current?.focus()
    setOpen(false)
  }
  return <div ref={help} data-memo-search="">
    <style>{searchStyles}</style>
    <button ref={trigger} type="button" aria-expanded={open} aria-label="搜索语法和筛选" title="搜索语法和筛选"
      onClick={() => setOpen(!open)}>
      <svg width="17" height="17" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.45" aria-hidden="true">
        <path d="M2 6h5m4 0h7M2 14h9m4 0h3"/><circle cx="9" cy="6" r="2"/><circle cx="13" cy="14" r="2"/>
      </svg>
    </button>
    {open && <section aria-label="组合搜索">
      <strong>包含内容</strong>
      <div>
        <button type="button" onClick={() => insert('has:image')}>图片</button>
        <button type="button" onClick={() => insert('has:table')}>表格</button>
        <button type="button" onClick={() => insert('has:todo')}>待办</button>
      </div>
      <dl>
        <dt>同时包含</dt><dd>会议 预算</dd>
        <dt>任一且排除</dt><dd>(会议 OR 讨论) -草稿</dd>
        <dt>完整短语</dt><dd>"项目 A"</dd>
        <dt>含子标签</dt><dd>#工作</dd>
        <dt>早于 / 晚于</dt><dd>before:2026-01-01<br />after:2025-10-01</dd>
      </dl>
      <small>日期按创建日筛选，不含当天。按 Enter 定位下一处，Shift + Enter 返回上一处。</small>
    </section>}
  </div>
}

// Only inspect rendered card bodies. CSS Highlights leave React's DOM, text
// selection, native undo, clipboard output and exported documents untouched.
const LIMIT = 300
function visibleMatches(root: HTMLElement, terms: readonly string[]): Range[] {
  const ranges: Range[] = []
  const pattern = terms.filter(t => t.length <= 512).map(t => t.replace(/[.*+?^$()|[\]\\]/g, '\\$&')).join('|')
  if (!pattern) return ranges
  const regex = new RegExp(pattern, 'giu')
  for (const body of root.querySelectorAll(':scope > [data-memo-id] > .fl-memo-body')) {
    const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (node.parentElement?.closest('button, [hidden], dialog, [aria-hidden="true"], style')) continue
      for (const match of (node.nodeValue ?? '').matchAll(regex)) {
        const range = document.createRange()
        range.setStart(node, match.index!)
        range.setEnd(node, match.index! + match[0].length)
        ranges.push(range)
        if (ranges.length === LIMIT) return ranges
      }
    }
  }
  return ranges
}

export function SearchMatches({ terms, total, paged, input }: {
  terms: readonly string[]; total: number; paged: boolean; input?: Input
}) {
  const bar = useRef<HTMLDivElement>(null)
  const [ranges, setRanges] = useState<Range[]>([])
  const [selected, setSelected] = useState<number>()
  const index = selected ?? 0
  const current = ranges[index]
  useEffect(() => {
    const root = bar.current?.parentElement
    if (!root) return
    const refresh = () => {
      setRanges(visibleMatches(root, terms))
      setSelected(undefined)
    }
    refresh()
    if (!terms.length) return
    // Opening a folded block, switching to an editor or finishing lazy code
    // highlighting replaces nodes. Coalesce those changes once per frame.
    let frame = 0
    const observer = new MutationObserver(events => {
      if (frame || !events.some(e => {
        if (e.target === root) return true
        const el = e.target instanceof Element ? e.target : e.target.parentElement
        return el?.matches('article.fl-memo') || el?.closest('[data-memo-id] > .fl-memo-body')
      })) return
      frame = requestAnimationFrame(() => { frame = 0; refresh() })
    })
    observer.observe(root, { childList: true, subtree: true, characterData: true })
    return () => { observer.disconnect(); cancelAnimationFrame(frame) }
  }, [terms])
  useEffect(() => {
    if (!ranges.length || typeof Highlight === 'undefined' || !CSS.highlights) return
    const matches = new Highlight(...ranges)
    CSS.highlights.set('flomo-results', matches)
    return () => { if (CSS.highlights.get('flomo-results') === matches) CSS.highlights.delete('flomo-results') }
  }, [ranges])
  useEffect(() => {
    if (!current || typeof Highlight === 'undefined' || !CSS.highlights) return
    const active = new Highlight(current)
    active.priority = 1
    CSS.highlights.set('flomo-current', active)
    return () => { if (CSS.highlights.get('flomo-current') === active) CSS.highlights.delete('flomo-current') }
  }, [current])
  const jump = (next: number) => {
    const at = (next + ranges.length) % ranges.length
    const match = ranges[at]
    if (!match?.startContainer.isConnected) return
    setSelected(at)
    const owner = bar.current?.closest('.fl-root')
    const element = match.startContainer.parentElement
    element?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    if (owner && owner.scrollHeight > owner.clientHeight) {
      const box = owner.getBoundingClientRect()
      const rect = match.getBoundingClientRect()
      owner.scrollBy(0, rect.top - box.top + (rect.height - box.height) / 2)
    }
  }
  useEffect(() => {
    const field = input?.current
    if (!field || !ranges.length) return
    const locate = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' || e.ctrlKey || e.metaKey || e.altKey || e.isComposing || e.keyCode === 229) return
      e.preventDefault()
      jump(e.shiftKey ? index - 1 : selected === undefined ? 0 : index + 1)
    }
    field.addEventListener('keydown', locate)
    return () => field.removeEventListener('keydown', locate)
  }, [input, ranges, selected])
  const text = current?.startContainer.nodeValue ?? ''
  return <div ref={bar} data-search-results="">
    {!paged && <span>共 {total} 条</span>}
    {current && <>
      <button type="button" aria-label="定位到匹配内容" onClick={() => jump(index)}>
        {current.startOffset > 18 && '…'}{text.slice(Math.max(0, current.startOffset - 18), current.startOffset)}
        <mark>{text.slice(current.startOffset, current.endOffset)}</mark>
        {text.slice(current.endOffset, current.endOffset + 36)}
      </button>
      <span role="status">{paged ? '本页 ' : ''}{index + 1} / {ranges.length}{ranges.length === LIMIT && '+'}</span>
      {ranges.length > 1 && <>
        <button type="button" aria-label="上一处匹配" onClick={() => jump(index - 1)}>↑</button>
        <button type="button" aria-label="下一处匹配" onClick={() => jump(index + 1)}>↓</button>
      </>}
    </>}
  </div>
}

const searchStyles = `
.fl-root [data-memo-search] { display: flex; flex: none; }
.fl-root [data-memo-search] button, .fl-root [data-search-results] button {
  border: none; background: none; font: inherit; color: inherit; cursor: pointer; padding: 4px 8px; border-radius: 6px;
}
.fl-root [data-memo-search] > button {
  display: grid; place-items: center; margin: -5px -7px; padding: 6px 8px; color: var(--flomo-text-soft);
}
.fl-root [data-memo-search] button:hover, .fl-root [data-memo-search] button[aria-expanded="true"],
.fl-root [data-search-results] button:hover { color: var(--flomo-green); background: var(--flomo-green-soft); }
.fl-root [data-memo-search] section {
  position: absolute; top: calc(100% + 8px); right: 0; z-index: 32; padding: 15px 16px;
  width: min(312px, calc(100vw - 32px)); max-height: 63dvh; overflow: auto;
  color: var(--flomo-text); background: var(--flomo-bg); font-size: 13px; line-height: 1.6;
  border: 1px solid var(--flomo-border); border-radius: 10px; box-shadow: 0 6px 25px #0001;
}
.fl-root [data-memo-search] section div { display: flex; gap: 8px; margin-top: 8px; }
.fl-root [data-memo-search] section button { flex: 1; border: 1px solid var(--flomo-border-strong); }
.fl-root [data-memo-search] dl { display: grid; grid-template-columns: auto 1fr; gap: 6px 16px; }
.fl-root [data-memo-search] dd { margin: 0; }
.fl-root [data-memo-search] dt, .fl-root [data-memo-search] small { color: var(--flomo-text-soft); }
.fl-root [data-search-results] {
  display: flex; gap: 4px; align-items: center; color: var(--flomo-text-soft); font-size: 13px;
  margin-bottom: 9px; line-height: 1.5;
}
.fl-root [data-search-results]:empty { display: none; }
.fl-root [data-search-results] span { white-space: nowrap; }
.fl-root [data-search-results] button:first-of-type {
  flex: 1 1 auto; min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis;
  color: var(--flomo-text); text-align: left;
}
.fl-root [data-search-results] button:not(:first-of-type) { font-size: 16px; min-width: 32px; color: var(--flomo-text); }
.fl-root [data-search-results] mark { background: #ffce68; color: #292114; }
.fl-root ::highlight(flomo-current) { background: #ffce68; color: #292114; }
.fl-root ::highlight(flomo-results) { background: #ffedaf; color: #292114; }
`
