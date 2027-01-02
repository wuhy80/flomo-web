import { useEffect, useMemo, useRef, useState } from 'react'
import { diffChars, diffLines } from 'diff'
import { outlineText } from '@flomo/core'
import type { EditorDrafts } from './editor-drafts.ts'
import type { VersionInfo } from './history-archive.ts'
import { diaryContent } from './editor-drafts.ts'
import { diaryTagOf } from './views.ts'

export interface HistoryProps {
  drafts: EditorDrafts
  id: string
  value: string
  day?: string
  restore: (next: string) => void
  busy?: boolean
}

export function comparison(a: string, b: string, titles = ['历史版本', '当前内容']) {
  // Align lines first. Bound character comparisons for very large rewrites.
  const lines = diffLines(a, b, { maxEditLength: 600 }) ?? [
    { value: a, removed: true, added: false }, { value: b, added: true, removed: false },
  ]
  const chunks = lines.flatMap((part, i) => {
    if (part.added && lines[i - 1]?.removed) return []
    const next = lines[i + 1]
    if (!part.removed || !next?.added) return [part]
    if (part.value.length + next.value.length > 10000) return [part, next]
    return diffChars(part.value, next.value, { maxEditLength: 240 }) ?? [part, next]
  })
  return [false, true].map((index) => <div key={Number(index)}>
    <strong>{titles[Number(index)]}</strong>
    <pre>{chunks.map((part, i) => (index ? part.removed : part.added) ? null :
      <span key={i} data-changed={!!(part.added || part.removed)}>{part.value}</span>)}</pre>
  </div>)
}

function sameVersion(a: VersionInfo, b?: VersionInfo) {
  return a.id === b?.id && a.time === b.time && a.key === b.key && a.text === b.text
}

export function History({ drafts, id, value, day, restore, busy }: HistoryProps) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [items, setItems] = useState<VersionInfo[]>([])
  const [body, setBody] = useState<{ row: VersionInfo; text?: string; failed?: boolean }>()
  const [index, setIndex] = useState(0)
  const [confirm, setConfirm] = useState<'restore' | 'clear'>()
  const [loading, setLoading] = useState(false)
  const [usage, setUsage] = useState('')
  useEffect(() => drafts.subscribe(() => {
    if (!dialog.current?.open) return
    const fresh = drafts.history(id)
    if (items.length === fresh.length && fresh.every((r, i) => sameVersion(r, items[i]))) return
    const chosen = items[index]
    const found = fresh.findIndex(r => sameVersion(r, chosen))
    setIndex(Math.max(0, found))
    setItems(fresh)
    setConfirm(undefined)
    const { used, limit } = drafts.historyUsage()
    setUsage(`已用 ${Math.ceil(used / 1000)} / ${limit / 1000} KB`)
  }), [drafts, id, items, index])
  useEffect(() => () => drafts.releaseHistory(id), [drafts, id])
  const selected = items[index]
  useEffect(() => {
    if (!selected || loading) return
    let active = true
    void drafts.versionText(selected).then(text => {
      if (active) setBody({ row: selected, text })
    }).catch(() => { if (active) setBody({ row: selected, failed: true }) })
    return () => { active = false }
  }, [selected, loading, drafts])
  const groups = useMemo(() => {
    const map = new Map<string, { index: number; label: string }[]>()
    items.forEach((item, index) => {
      const stamp = new Date(item.time)
      const date = stamp.toLocaleDateString()
      const rows = map.get(date) ?? []
      const size = item.size === undefined ? outlineText(item.text ?? '').length + ' 字'
        : item.size < 1000 ? item.size + ' B' : Math.ceil(item.size / 1000) + ' KB'
      rows.push({ index, label: stamp.toLocaleTimeString() + ' · ' + size })
      map.set(date, rows)
    })
    return [...map]
  }, [items])
  const currentBody = selected && body?.row === selected ? body : undefined
  const old = currentBody?.text
  const current = useMemo(() => old !== undefined && day ? diaryContent(value, diaryTagOf(day)) : value,
    [old, value, day])
  const diff = useMemo(() => old === undefined ? null : comparison(outlineText(old, true), outlineText(current, true)), [old, current])
  return <>
    <button type="button" aria-label="版本历史" title="查看或恢复本机历史版本" onClick={() => {
      setItems([])
      setBody(undefined)
      setConfirm(undefined)
      setIndex(0)
      dialog.current?.showModal()
      setLoading(true)
      void drafts.refreshHistory(id).finally(() => {
        if (!dialog.current?.open) return
        setItems(drafts.history(id))
        const { used, limit } = drafts.historyUsage()
        setUsage(`已用 ${Math.ceil(used / 1000)} / ${limit / 1000} KB`)
        setLoading(false)
      })
    }}>历史</button>
    <dialog ref={dialog} className="fl-history" aria-label="版本历史" onClose={() => { drafts.releaseHistory(id); setItems([]); setBody(undefined) }}>
      <header><strong>版本历史</strong>
        <button type="button" aria-label="关闭历史" onClick={() => dialog.current?.close()}>×</button>
      </header>
      <p>本机加密保存，每篇最多 {drafts.historyLimit} 版。自动保存按分钟合并。{usage && '所有笔记共用，' + usage + '。'}</p>
      {drafts.historyWarning && <div role="alert">{drafts.historyWarning}</div>}
      {loading ? <p role="status">正在读取本机历史…</p> : selected ? <>
        <select aria-label="选择版本" value={index} onChange={e => { setIndex(Number(e.target.value)); setConfirm(undefined) }}>
          {groups.map(([date, rows]) => <optgroup key={date} label={date}>
            {rows.map(row => <option key={row.index} value={row.index}>{date} {row.label}</option>)}
          </optgroup>)}
        </select>
        {currentBody?.failed ? <p role="alert">此版本无法读取，请选择其他版本。</p>
          : old === undefined ? <p role="status">正在读取所选版本…</p> : <div className="fl-version-diff">{diff}</div>}
        <footer>
          <button type="button" onClick={() => {
            if (confirm !== 'clear') return setConfirm('clear')
            void drafts.forgetHistory(id)
            setConfirm(undefined)
          }}>{confirm === 'clear' ? '确认清空本篇历史' : '清空本篇历史'}</button>
          <button type="button" disabled={busy || old === undefined || old === current} onClick={() => {
            if (old === undefined) return
            if (confirm !== 'restore') return setConfirm('restore')
            dialog.current?.close()
            restore(old)
          }}>{confirm === 'restore' ? '确认恢复到编辑器' : old === current ? '与当前相同' : '恢复此版本'}</button>
        </footer>
      </> : <p>暂时没有历史版本。修改已保存的笔记后，上一版会显示在这里。</p>}
    </dialog>
  </>
}
