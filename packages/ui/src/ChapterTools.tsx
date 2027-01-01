import { useContext, useRef, useState } from 'react'
import type { Memo } from '@flomo/core'
import { EditorDialog, NoteActionsContext } from './EditorSafety.tsx'
import type { LiveRow } from './markdown-live.ts'
import type { OutlineHeading } from './outline.ts'
import { changeBlock, sectionEnd } from './markdown-document.ts'

interface Section extends OutlineHeading { start: number; index: number }
interface Edit { value: string; caret: number }

export function ChapterTools({ rows, value, headings, current, close, jump, apply }: {
  rows: LiveRow[]; value: string; headings: Section[]; current: number
  close: () => void; jump: (at: number) => void; apply: (edit: Edit) => void
}) {
  const [query, search] = useState('')
  const [hidden, fold] = useState(new Set<number>())
  const [edit, setEdit] = useState<{ from: number; to: number; text: string; original: string }>()
  const drag = useRef<Section>()
  const start = (h: Section) => {
    const to = rows[sectionEnd(rows, h.index) - 1]!.end
    const text = value.slice(h.start, to)
    setEdit({ from: h.start, to, text, original: text })
  }
  const exit = () => {
    if (!edit) return close()
    if (edit.original === edit.text || window.confirm('放弃本节未应用的修改？')) setEdit(undefined)
  }
  if (edit) return <EditorDialog title="编辑本节" close={exit}>
    <textarea autoFocus aria-label="本节 Markdown" value={edit.text} onChange={e => setEdit({ ...edit, text: e.target.value })} />
    <footer>
      <button className="fl-button" type="button" onClick={exit}>返回目录</button>
      <button className="fl-button fl-button-primary" type="button" disabled={!edit.text.trim()}
        onClick={() => apply({ value: value.slice(0, edit.from) + edit.text + value.slice(edit.to), caret: edit.from })}>应用到正文</button>
    </footer>
  </EditorDialog>
  const move = (from: Section, at: number) => {
    const result = changeBlock(rows, from.index, at, 'move')
    if (result) apply(result)
  }
  // Track the bounds of each branch once. Arrow buttons reorder siblings
  // without detaching a nested heading from its parent.
  const siblings = new Map<Section, { prev?: Section; next?: Section }>()
  const stack: Section[] = []
  for (const h of headings) {
    while (stack.length && stack.at(-1)!.level > h.level) stack.pop()
    const prev = stack.at(-1)?.level === h.level ? stack.pop() : undefined
    if (prev) siblings.get(prev)!.next = h
    siblings.set(h, { prev })
    stack.push(h)
  }
  let skipTo = 0
  const needle = query.trim().toLowerCase()
  const list = headings.filter(h => {
    if (needle) return h.title.toLowerCase().includes(needle)
    if (h.index < skipTo) return false
    if (hidden.has(h.index)) skipTo = sectionEnd(rows, h.index)
    return true
  })
  return <EditorDialog title="章节管理" close={close}>
    <input autoFocus type="search" aria-label="搜索标题" placeholder="搜索标题" value={query} onChange={e => search(e.target.value)} />
    <div className="fl-chapter-list">
      {!list.length && <p>未找到标题</p>}
      {list.map((h, i) => {
        const end = sectionEnd(rows, h.index)
        const { prev, next } = siblings.get(h)!
        const nested = list[i + 1] && list[i + 1]!.index < end
        const collapsed = hidden.has(h.index)
        return <div key={h.index} data-current={h.line === current} draggable={!needle}
          style={{ paddingInlineStart: Math.min(4, h.level - 1) * 10 }}
          onDragStart={e => { drag.current = h; e.dataTransfer.setData('text/plain', h.title) }}
          onDragEnd={() => { drag.current = undefined }}
          onDragOver={e => { if (drag.current && drag.current.level === h.level) e.preventDefault() }}
          onDrop={e => {
            e.preventDefault()
            const from = drag.current
            drag.current = undefined
            if (from && from !== h && from.level === h.level) move(from, from.index > h.index ? h.index : end)
          }}>
          <button type="button" aria-expanded={!collapsed} disabled={!!needle || (!nested && !collapsed)}
            aria-label={(collapsed ? '展开 ' : '折叠 ') + h.title}
            onClick={() => {
              const next = new Set(hidden)
              if (collapsed) next.delete(h.index)
              else next.add(h.index)
              fold(next)
            }}>{collapsed ? '▸' : nested ? '▾' : '·'}</button>
          <button type="button" title={h.title} onClick={() => jump(h.start)}>{h.title}</button>
          {!needle && <>
            <button type="button" aria-label={'上移 ' + h.title} disabled={!prev} onClick={() => prev && move(h, prev.index)}>↑</button>
            <button type="button" aria-label={'下移 ' + h.title} disabled={!next} onClick={() => next && move(h, sectionEnd(rows, next.index))}>↓</button>
          </>}
          <button type="button" aria-label={'编辑本节 ' + h.title} onClick={() => start(h)}>编辑</button>
        </div>
      })}
    </div>
  </EditorDialog>
}

export function TransferBlock({ rows, index, memos, memoId, close, apply }: {
  rows: LiveRow[]; index: number; memos?: readonly Memo[]; memoId?: string; close: () => void
  apply: (edit?: Edit) => void
}) {
  const notes = useContext(NoteActionsContext)
  const [query, search] = useState('')
  const [error, warn] = useState('')
  const [target, choose] = useState('')
  if (!notes || !rows[index]) return null
  const text = rows.slice(index, sectionEnd(rows, index)).map(r => r.source).join('\n')
  const rest = changeBlock(rows, index, index, 'delete')
  const canMove = !!notes.append && !!rest?.value.trim()
  const matches = canMove ? memos?.filter(m => m.id !== memoId && m.editorMode !== 'outline' &&
    m.content.toLowerCase().includes(query.trim().toLowerCase())).slice(0, 30) : []
  return <EditorDialog title="提取或移动段落" close={close}>
    <pre>{text}</pre>
    {canMove && !!memos?.length && <>
      <input type="search" aria-label="搜索目标笔记" placeholder="搜索目标笔记" value={query}
        onChange={e => { search(e.target.value); choose(''); warn('') }} />
      <select aria-label="移动到笔记" value={target} onChange={e => { choose(e.target.value); warn('') }}>
        <option value="">选择要追加到的笔记</option>
        {matches?.map(m => <option key={m.id} value={m.id}>{m.content.slice(0, 56)}</option>)}
      </select>
      <p>移动会立即追加到目标笔记，并从当前草稿移除。请保存正文以完成移动。</p>
    </>}
    {error && <div role="alert">{error}</div>}
    <footer>
      <button className="fl-button" type="button" onClick={() => { notes.create(text); apply() }}>复制为新笔记</button>
      {canMove && !!memos?.length && <button className="fl-button fl-button-primary" type="button" disabled={!target}
        onClick={() => {
          if (!notes.append?.(target, text)) return warn('目标笔记有待处理的草稿或不可编辑，请先检查。')
          apply(rest!)
        }}>移动段落</button>}
    </footer>
  </EditorDialog>
}
