import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { RefObject } from 'react'
import { protectMatches, protectedSourceSpans, type DocumentHit, type SourceRange } from './markdown-document.ts'
import { matchSource, replaceMatches, searchPattern, type Matches, type SearchRequest } from './document-search.ts'

function useMatches(request: SearchRequest) {
  const [received, update] = useState<{ request: SearchRequest; result: Matches }>()
  const protectedSpans = useMemo(() => protectedSourceSpans(request.value), [request.value])
  useEffect(() => {
    if (!request.query || !request.regex) return
    let cancel: (() => void) | undefined
    const timer = setTimeout(() => {
      cancel = searchPattern(request, result => update({ request, result }))
    }, 100)
    return () => { clearTimeout(timer); cancel?.() }
  }, [request])
  return useMemo(() => {
    const result = request.query && request.regex
      ? received?.request === request ? received.result : undefined
      : matchSource(request)
    return { hits: protectMatches(result?.ranges ?? [], protectedSpans), pending: !result, error: result?.error }
  }, [request, received, protectedSpans])
}

/** Textareas have no styleable text nodes. Mirror the source by geometry
 * alone; the real field owns selection, keyboard input, undo and clipboard.
 * Keep the focused search input visible by scrolling only its sibling field. */
function useHighlights(field: RefObject<HTMLTextAreaElement>, hits: DocumentHit[], index: number) {
  const layerRef = useRef<HTMLDivElement>()
  // Bound DOM size on one-letter queries. Advancing to another hit within
  // this page only changes the active mark, without rebuilding the mirror.
  const from = Math.floor(Math.max(index, 0) / 500) * 500
  useLayoutEffect(() => {
    const el = field.current
    const parent = el?.closest<HTMLElement>('.fl-md-source')
    if (!el || !parent || !hits.length || el.closest('.fl-md-live')) return
    const layer = document.createElement('div')
    layerRef.current = layer
    layer.setAttribute('aria-hidden', 'true')
    layer.dataset.findHighlights = ''
    const align = () => {
      const style = getComputedStyle(el)
      Object.assign(layer.style, {
        top: el.offsetTop + el.clientTop + 'px', left: el.offsetLeft + el.clientLeft + 'px',
        width: el.clientWidth + 'px', height: el.clientHeight + 'px', padding: style.padding,
        font: style.font, lineHeight: style.lineHeight, letterSpacing: style.letterSpacing,
        tabSize: style.tabSize, wordBreak: style.wordBreak, whiteSpace: style.whiteSpace, overflowWrap: style.overflowWrap,
      })
    }
    const follow = () => { layer.scrollTop = el.scrollTop; layer.scrollLeft = el.scrollLeft }
    let start = 0
    const text = el.value
    for (const hit of hits.slice(from, from + 500)) {
      const mark = document.createElement('mark')
      mark.textContent = text.slice(hit.at, hit.end)
      layer.append(text.slice(start, hit.at), mark)
      start = hit.end
    }
    layer.append(text.slice(start), '\u200b')
    parent.append(layer)
    align()
    follow()
    const resize = new ResizeObserver(() => { align(); follow() })
    resize.observe(el)
    el.addEventListener('scroll', follow)
    return () => {
      resize.disconnect()
      el.removeEventListener('scroll', follow)
      layerRef.current = undefined
      layer.remove()
    }
  }, [field, hits, from])
  useLayoutEffect(() => {
    const el = field.current
    const layer = layerRef.current
    const selected = layer?.children[index - from]
    if (!el || !layer || !(selected instanceof HTMLElement)) return
    layer.querySelector('[data-current]')?.removeAttribute('data-current')
    selected.dataset.current = ''
    const top = selected.offsetTop
    if (top < el.scrollTop || top + selected.offsetHeight > el.scrollTop + el.clientHeight) {
      el.scrollTop = Math.max(0, top - el.clientHeight / 3)
      layer.scrollTop = el.scrollTop
    }
  }, [field, hits, index, from])
}

export function MarkdownFind({ field, value, initial, replace, close, jump, commit }: {
  field: RefObject<HTMLTextAreaElement>; value: string; initial: string; replace: boolean; close: () => void
  jump: (start: number, end: number) => void; commit: (next: string, caret: number) => void
}) {
  const [query, setQuery] = useState(initial)
  const [exact, setExact] = useState(false)
  const [regex, setRegex] = useState(false)
  const [inSelection, restrict] = useState(false)
  const [scope, setScope] = useState(() => {
    const el = field.current
    return el && el.selectionStart !== el.selectionEnd
      ? { value, bounds: { at: el.selectionStart, end: el.selectionEnd } as SourceRange } : undefined
  })
  const bounds = scope?.value === value ? scope.bounds : undefined
  const replaceInput = useRef<HTMLInputElement>(null)
  const [replacement, setReplacement] = useState('')
  const [replacing, setReplacing] = useState(replace)
  const [index, setIndex] = useState(0)
  const [error, setError] = useState('')
  const [confirmed, setConfirmed] = useState<SearchRequest>()
  const request = useMemo(() => ({
    value, query: inSelection && !bounds ? '' : query, exact, regex, bounds: inSelection ? bounds : undefined,
  }), [value, query, exact, regex, inSelection, bounds])
  const matches = useMatches(request)
  const { hits } = matches
  const following = useRef<number>()
  useEffect(() => {
    if (matches.pending || following.current === undefined) return
    const at = following.current
    following.current = undefined
    setIndex(Math.max(0, hits.findIndex(h => h.at >= at)))
  }, [hits, matches.pending])
  const i = Math.min(index, hits.length - 1)
  const hit = hits[i]
  const editable = useMemo(() => hits.filter(h => h.editable), [hits])
  useHighlights(field, hits, i)
  const reset = () => {
    following.current = undefined
    setIndex(0)
    setConfirmed(undefined)
    setError('')
  }
  const step = (n: number) => { if (hits.length) setIndex((i + hits.length + n) % hits.length) }
  const locate = () => {
    if (!hit) return
    jump(hit.at, hit.end)
    close()
  }
  const apply = (all: boolean) => {
    if (!hit || field.current?.value !== value) return
    if (all && confirmed !== request) return setConfirmed(request)
    let edit
    try { edit = replaceMatches(value, all ? editable : [hit], replacement) }
    catch (cause) { setError((cause as Error).message); return }
    if (!edit) return
    if (bounds && inSelection) setScope({ value: edit.next, bounds: { ...bounds, end: bounds.end + edit.next.length - value.length } })
    commit(edit.next, edit.caret)
    setConfirmed(undefined)
    if (all) close()
    else {
      if (value === edit.next) step(1)
      else following.current = edit.caret
      replaceInput.current?.focus({ preventScroll: true })
    }
  }
  const warning = inSelection && !bounds ? '选区内容已变化，请重新选择或关闭「仅选区」。' : matches.error || error
  return <div className="fl-find fl-md-find" role="search" onKeyDown={e => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return
    if (e.key === 'Escape') close()
    else if (e.key === 'Enter' && e.target instanceof HTMLInputElement) {
      if (e.ctrlKey || e.metaKey) locate()
      else step(e.shiftKey ? -1 : 1)
    } else return
    e.preventDefault()
    e.stopPropagation()
  }}>
    <div className="fl-day-actions">
      <input type="search" autoFocus aria-label="查找本篇" placeholder="查找本篇…" value={query}
        onFocus={e => e.target.select()} onChange={e => { setQuery(e.target.value); reset() }} />
      <small role="status">{matches.pending ? '查找中…' : i + 1 + ' / ' + hits.length}</small>
      <button type="button" disabled={!hit} aria-label="上一个匹配" onClick={() => step(-1)}>↑</button>
      <button type="button" disabled={!hit} aria-label="下一个匹配" onClick={() => step(1)}>↓</button>
      <button type="button" disabled={!hit} onClick={locate}>定位</button>
      <button type="button" aria-pressed={replacing} onClick={() => { setConfirmed(undefined); setReplacing(!replacing) }}>替换</button>
      <button type="button" aria-label="关闭查找" onClick={close}>×</button>
    </div>
    <div className="fl-day-actions">
      <button type="button" aria-pressed={exact} onClick={() => { setExact(!exact); reset() }}>区分大小写</button>
      <button type="button" aria-pressed={regex} onClick={() => { setRegex(!regex); reset() }}>正则表达式</button>
      <button type="button" aria-pressed={inSelection} disabled={!bounds && !inSelection}
        title="先选中文字再打开查找" onClick={() => { restrict(!inSelection); reset() }}>仅选区</button>
    </div>
    {warning && <small role="alert">{warning}</small>}
    {regex && !warning && <small>忽略空匹配，替换为原样文本。</small>}
    {hit && <div className="fl-match" aria-live="polite">
      {value.slice(Math.max(0, hit.at - 24), hit.at)}<mark>{value.slice(hit.at, hit.end)}</mark>{value.slice(hit.end, hit.end + 32)}
    </div>}
    {replacing && <div className="fl-day-actions">
      <input ref={replaceInput} type="text" aria-label="替换为" placeholder="替换为…" value={replacement}
        onChange={e => { setReplacement(e.target.value); setConfirmed(undefined); setError('') }} />
      <button type="button" disabled={!hit?.editable} onClick={() => apply(false)}>替换此处</button>
      <button type="button" disabled={!editable.length} onClick={() => apply(true)}>
        {confirmed === request ? '确认替换 ' + editable.length + ' 处' : '全部替换'}</button>
      {editable.length < hits.length && <small>跳过 {hits.length - editable.length} 处代码、链接、公式或日记标签</small>}
    </div>}
  </div>
}
