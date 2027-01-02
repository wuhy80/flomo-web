import { useEffect, useRef, useState } from 'react'
import { exportFilename } from '@flomo/core'
import type { ArchiveWriter, Memo } from '@flomo/core'
import { downloadBlob } from './download.ts'
import { diaryDayOf } from './views.ts'
import type { FlomoSession } from './session.ts'

export function Pack({ label, disabled, filename, build, onDownloaded }: {
  label: string; disabled?: boolean; filename: string
  build: (writer: ArchiveWriter) => Promise<void>
  onDownloaded?: () => void
}) {
  const job = useRef<AbortController>()
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => () => { job.current?.abort() }, [])
  const run = async () => {
    if (job.current) return
    const controller = new AbortController()
    job.current = controller
    setBusy(true)
    setStatus('正在打包…')
    try {
      const { archiveBlob } = await import('./journal-archive.ts')
      const blob = await archiveBlob(build, (n, total) => {
        if (total) setStatus('正在打包图片 ' + n + ' / ' + total)
      }, controller.signal)
      controller.signal.throwIfAborted()
      if (!downloadBlob(filename, blob)) throw Error('请允许浏览器下载后重试。')
      onDownloaded?.()
      setStatus('已生成 ' + filename + '，请查看浏览器下载。')
    } catch (e) {
      setStatus(controller.signal.aborted ? '已取消打包。' :
        '未生成文件，请检查图片和网络。' + (e instanceof Error ? e.message : ''))
    } finally {
      job.current = undefined
      setBusy(false)
    }
  }
  return <div className="fl-day-actions">
    <button type="button" className="fl-day-primary" disabled={busy || disabled} onClick={run}>{label}</button>
    {busy && <button type="button" onClick={() => job.current?.abort()}>取消打包</button>}
    <small role="status">{status}</small>
  </div>
}

export function DiaryExport({ memos, session, period }: {
  memos: readonly Memo[]; session: FlomoSession; period: string
}) {
  const [images, include] = useState(true)
  const count = memos.filter(memo => memo.tags.some(t => diaryDayOf(t)?.startsWith(period))).length
  return <section className="fl-archive">
    <h3>{period || '全部'} · 导出日记</h3>
    <p>共 {count} 条已保存的记录，同一天的多条记录会分别保留。ZIP 包中每篇一份 Markdown，附带可跳转的目录。</p>
    <label><input type="checkbox" checked={images} onChange={e => include(e.target.checked)} /> 包含图片并改为相对路径</label>
    <p>文件是明文，请妥善保管。外部网址保持原样。{!images && '不包含图片时，附件引用只能在原保险库中使用。'}</p>
    <Pack key={period + images} label="下载日记 ZIP" disabled={!count} filename={'日记-' + (period || '全部') + '.zip'} build={async writer => {
      const { datedNotes, exportDiaries } = await import('./journal-archive.ts')
      await exportDiaries(datedNotes(memos, period), images, ref => session.readImage(ref), writer)
    }} />
  </section>
}

export function VaultBackup({ session }: { session: FlomoSession }) {
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  if (!session.backup) return null
  return <details className="fl-archive">
    <summary>完整加密备份与恢复</summary>
    <p>打包当前保险库中的笔记、回收站、待办、标签、引用的仓库及对象存储图片，并附上本机日记书签。外部网址保持原样。请先保存草稿，备份不包含本机历史、草稿、设备设置或登录信息。</p>
    <Pack label="下载加密备份" filename={exportFilename('zip')} build={writer => session.backup!(writer)} />
    <p>恢复时请解压到新的空白私有仓库根目录，保留文件结构。连接新仓库后，用原密码或恢复码解锁。请将密码或恢复码与备份分开保管。</p>
    {session.importBookmarks && <>
      <p>如有书签，解锁后可单独导入备份内的 diary-bookmarks.json。只补充缺少的书签。</p>
      <label className="fl-button">导入备份书签
        <input className="fl-visually-hidden" type="file" accept=".json" disabled={busy} onChange={async e => {
          const file = e.target.files?.[0]
          e.target.value = ''
          if (!file) return
          setBusy(true)
          try {
            const n = await session.importBookmarks!(await file.text())
            setMessage('已新增 ' + n + ' 条本机书签。')
          } catch { setMessage('导入失败，请选择同一保险库备份中的书签文件，并检查本机存储空间。') }
          finally { setBusy(false) }
        }} />
      </label> <small role="status">{message}</small>
    </>}
  </details>
}
