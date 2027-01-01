import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { downloadText } from './download.ts'
import { letter } from './table-grid.ts'
import { CSV_LIMIT, readCsv, visibleTableRows, writeCsv, type SortKey } from './table-data.ts'

interface Props {
  head: string[]
  results: string[][]
  formulas: boolean
  order: SortKey[]
  sort: (order: SortKey[]) => void
  load: (data: string[][]) => void
  locate: (row: number, column: number) => void
  close: () => void
}

/** A non-destructive view over displayed values. Filtering inside the editable
 * grid would make a shift-click or paste overwrite hidden cells. */
export function TableData({ head, results, formulas, order, sort, load, locate, close }: Props) {
  const ref = useRef<HTMLDialogElement>(null)
  const [query, setQuery] = useState('')
  const [column, setColumn] = useState(-1)
  const [keys, setKeys] = useState(order)
  const [page, setPage] = useState(0)
  const [message, setMessage] = useState('')
  const [incoming, setIncoming] = useState<string[][]>()
  const [loading, setLoading] = useState(false)
  const id = useId()
  useLayoutEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  const visible = useMemo(() => visibleTableRows(results, { query, column }, keys), [results, query, column, keys])
  const size = Math.min(40, Math.max(1, Math.floor(1000 / head.length)))
  const pages = Math.max(1, Math.ceil(visible.length / size))
  const name = (text: string, i: number) => letter(i) + (text.trim() ? ' · ' + text.slice(0, 32) : '')
  const finish = (action?: () => void) => {
    ref.current?.close()
    close()
    action?.()
  }
  const selectFile = async (file: File) => {
    setIncoming(undefined)
    setMessage('')
    setLoading(true)
    try {
      if (file.size > CSV_LIMIT) throw Error('CSV 超过 250 KB，请分批导入。')
      const source = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())
      setIncoming(readCsv(source))
    } catch (error) {
      setMessage(error instanceof TypeError ? '请使用 UTF-8 编码保存 CSV。' :
        error instanceof Error ? error.message : '无法读取 CSV。')
    } finally { setLoading(false) }
  }
  return <dialog className="fl-image-dialog fl-table-data" aria-label="表格数据" ref={ref}
    onCancel={e => { e.preventDefault(); e.stopPropagation(); finish() }}
    onKeyDown={e => e.stopPropagation()} onClick={e => e.stopPropagation()}>
    <header>
      <strong>筛选与排序</strong>
      <button type="button" aria-label="关闭表格数据" onClick={() => finish()}>×</button>
    </header>
    <div className="fl-data-row">
      <select aria-label="筛选列" value={column} onChange={e => { setColumn(+e.target.value); setPage(0) }}>
        <option value={-1}>全部列</option>
        {head.map((text, i) => <option key={i} value={i}>{name(text, i)}</option>)}
      </select>
      <input type="search" aria-label="筛选行" placeholder="输入筛选内容…" value={query}
        onChange={e => { setQuery(e.target.value); setPage(0) }} />
    </div>
    {keys.map(({ column: key, ascending }, i) =>
      <div className="fl-data-row" key={i}>
        <select aria-label={'第 ' + (i + 1) + ' 排序列'} value={key}
          onChange={e => { setKeys(keys.map((k, n) => n === i ? { ...k, column: +e.target.value } : k)); setPage(0) }}>
          {head.map((text, n) => <option key={n} value={n}
            disabled={n !== key && keys.some(k => k.column === n)}>{name(text, n)}</option>)}
        </select>
        <button type="button" onClick={() => {
          setKeys(keys.map((k, n) => n === i ? { ...k, ascending: !ascending } : k)); setPage(0)
        }}>{ascending ? '升序 ↑' : '降序 ↓'}</button>
        <button type="button" aria-label={'移除第 ' + (i + 1) + ' 个排序条件'}
          onClick={() => setKeys(keys.filter((_, n) => n !== i))}>移除</button>
      </div>)}
    <div className="fl-data-row">
      <button type="button" disabled={keys.length >= head.length} onClick={() => {
        const column = head.findIndex((_, index) => !keys.some(k => k.column === index))
        setKeys([...keys, { column, ascending: true }])
        setPage(0)
      }}>＋ 排序条件</button>
      <button type="button" disabled={formulas || !keys.length || !!query.trim() || results.length < 2}
        onClick={() => finish(() => sort(keys))}>应用到整表</button>
    </div>
    <small>{formulas ? '公式表仅预览排序，保留原始行号和引用。' :
      query.trim() ? '筛选仅影响预览和导出。清空筛选可将排序应用到整表。' : '按条件顺序排序。点击行号回到原表编辑。'}</small>
    <div className="fl-data-results" role="region" aria-label="筛选结果" tabIndex={0}>
      <table><thead><tr><th>行号</th>{head.map((text, i) => <th key={i}>{text || letter(i)}</th>)}</tr></thead>
        <tbody>
          {visible.slice(page * size, (page + 1) * size).map(i => <tr key={i}>
            <td><button type="button" aria-label={'定位第 ' + (i + 2) + ' 行'}
              onClick={() => finish(() => locate(i + 1, Math.max(0, column)))}>{i + 2}</button></td>
            {results[i]!.map((s, j) => <td key={j} title={s}>{s}</td>)}
          </tr>)}
        </tbody>
      </table>
    </div>
    <div className="fl-data-row">
      <span role="status">{visible.length} / {results.length} 行</span>
      {pages > 1 && <>
        <button type="button" disabled={!page} onClick={() => setPage(page - 1)}>上一页</button>
        <small>{page + 1} / {pages}</small>
        <button type="button" disabled={page + 1 >= pages} onClick={() => setPage(page + 1)}>下一页</button>
      </>}
    </div>
    <div className="fl-data-row">
      <label htmlFor={id}>导入 CSV</label>
      <input type="file" id={id} disabled={loading} accept=".csv,text/csv" onChange={e => {
        const file = e.currentTarget.files?.[0]
        e.currentTarget.value = ''
        if (file) void selectFile(file)
      }} />
      <button type="button" disabled={!visible.length} onClick={() => {
        try {
          if (!downloadText('表格.csv', writeCsv([head, ...visible.map(i => results[i]!)]), 'text/csv')) throw Error()
          setMessage('已导出 ' + visible.length + ' 行。')
        } catch { setMessage('无法下载 CSV，请检查浏览器下载权限。') }
      }}>导出 CSV</button>
    </div>
    <small>导出当前筛选结果和公式值，文件为明文。以公式符号开头的文本会加单引号保护。</small>
    {incoming && <>
      <p>首行作为表头，共 {incoming.length - 1} 行 × {incoming[0]!.length} 列。单元格内换行会转为空格。</p>
      <button type="button" onClick={() => finish(() => load(incoming))}>替换表格，可撤销</button>
    </>}
    {message && <p role="status">{message}</p>}
  </dialog>
}
