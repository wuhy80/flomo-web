import { useRef, useState } from 'react'
import type { EditorDrafts, Revision } from './editor-drafts.ts'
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

function comparison(a: string, b: string) {
  const left = a.split('\n')
  const right = b.split('\n')
  let start = 0
  let tail = 0
  const length = Math.min(left.length, right.length)
  while (start < length && left[start] === right[start]) start++
  while (tail + start < length && left.at(-1 - tail) === right.at(-1 - tail)) tail++
  return [left, right].map((lines, index) => <div key={index}>
    <strong>{index ? '当前内容' : '历史版本'}</strong>
    <pre>{lines.map((line, i) => <span data-changed={i >= start && i < lines.length - tail} key={i}>{line + '\n'}</span>)}</pre>
  </div>)
}

export function History({ drafts, id, value, day, restore, busy }: HistoryProps) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [items, setItems] = useState<Revision[]>([])
  const [index, setIndex] = useState(0)
  const [confirm, setConfirm] = useState<'restore' | 'clear'>()
  const old = items[index]
  const current = old && day ? diaryContent(value, diaryTagOf(day)) : value
  return <>
    <button type="button" aria-label="版本历史" title="查看或恢复本机历史版本" onClick={() => {
      setItems(drafts.history(id))
      setConfirm(undefined)
      setIndex(0)
      dialog.current?.showModal()
    }}>历史</button>
    <dialog ref={dialog} className="fl-history" aria-label="版本历史" onClose={() => setItems([])}>
      <header><strong>版本历史</strong>
        <button type="button" aria-label="关闭历史" onClick={() => dialog.current?.close()}>×</button>
      </header>
      <p>本机加密保存最近 15 个版本，空间不足时会减少。自动保存按分钟合并。</p>
      {old ? <>
        <select aria-label="选择版本" value={index} onChange={e => { setIndex(Number(e.target.value)); setConfirm(undefined) }}>
          {items.map((item, i) => <option key={i} value={i}>{new Date(item.time).toLocaleString()} · {item.text.length} 字</option>)}
        </select>
        <div className="fl-version-diff">{comparison(old.text, current)}</div>
        <footer>
          <button type="button" onClick={() => {
            if (confirm !== 'clear') return setConfirm('clear')
            void drafts.forgetHistory(id)
            setItems([])
          }}>{confirm === 'clear' ? '确认清空本篇历史' : '清空本篇历史'}</button>
          <button type="button" disabled={busy || old.text === current} onClick={() => {
            if (confirm !== 'restore') return setConfirm('restore')
            dialog.current?.close()
            restore(old.text)
          }}>{confirm === 'restore' ? '确认恢复到编辑器' : old.text === current ? '与当前相同' : '恢复此版本'}</button>
        </footer>
      </> : <p>暂时没有历史版本。修改已保存的笔记后，上一版会显示在这里。</p>}
    </dialog>
  </>
}
