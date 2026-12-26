import { useMemo, useRef, useState } from 'react'
import { documentHits } from './markdown-document.ts'

export function MarkdownFind({ value, initial, replace, close, jump, commit }: {
  value: string; initial: string; replace: boolean; close: () => void
  jump: (start: number, end: number) => void; commit: (next: string, caret: number) => void
}) {
  const [query, setQuery] = useState(initial)
  const replaceInput = useRef<HTMLInputElement>(null)
  const [replacement, setReplacement] = useState('')
  const [replacing, setReplacing] = useState(replace)
  const [index, setIndex] = useState(0)
  const [confirmed, setConfirmed] = useState<string>()
  const hits = useMemo(() => documentHits(value, query), [value, query])
  const i = Math.min(index, hits.length - 1)
  const hit = hits[i]
  const editable = hits.filter(h => h.editable)
  const step = (n: number) => { if (hits.length) setIndex((i + hits.length + n) % hits.length) }
  const locate = () => {
    if (!hit) return
    jump(hit.at, hit.at + query.length)
    close()
  }
  const apply = (all: boolean) => {
    if (!hit) return
    if (all && confirmed !== value) return setConfirmed(value)
    let previous = 0
    const pieces = []
    for (const { at } of all ? editable : [hit]) {
      pieces.push(value.slice(previous, at), replacement)
      previous = at + query.length
    }
    const next = pieces.join('') + value.slice(previous)
    commit(next, (all ? editable[0]! : hit).at + replacement.length)
    setConfirmed(undefined)
    if (all) close()
    else {
      const following = documentHits(next, query).findIndex(h => h.at >= hit.at + replacement.length)
      setIndex(Math.max(0, following))
      replaceInput.current?.focus({ preventScroll: true })
    }
  }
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
      <input type="search" autoFocus aria-label="查找本篇" placeholder="查找本篇" value={query}
        onChange={e => { setQuery(e.target.value); setIndex(0); setConfirmed(undefined) }} />
      <small>{i + 1} / {hits.length}</small>
      <button type="button" aria-label="上一个匹配" onClick={() => step(-1)}>↑</button>
      <button type="button" aria-label="下一个匹配" onClick={() => step(1)}>↓</button>
      <button type="button" disabled={!hit} onClick={locate}>定位</button>
      <button type="button" aria-pressed={replacing} onClick={() => setReplacing(!replacing)}>替换</button>
      <button type="button" aria-label="关闭查找" onClick={close}>×</button>
    </div>
    {hit && <div className="fl-match" aria-live="polite">
      {value.slice(Math.max(0, hit.at - 24), hit.at)}<mark>{query}</mark>{value.slice(hit.at + query.length, hit.at + query.length + 32)}
    </div>}
    {replacing && <div className="fl-day-actions">
      <input ref={replaceInput} type="text" aria-label="替换为" placeholder="替换为" value={replacement}
        onChange={e => { setReplacement(e.target.value); setConfirmed(undefined) }} />
      <button type="button" disabled={!hit?.editable} onClick={() => apply(false)}>替换此处</button>
      <button type="button" disabled={!editable.length} onClick={() => apply(true)}>
        {confirmed === value ? '确认替换 ' + editable.length + ' 处' : '全部替换'}</button>
      {editable.length < hits.length && <small>跳过 {hits.length - editable.length} 处代码、链接或日记标签</small>}
    </div>}
  </div>
}
