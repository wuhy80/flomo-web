import { useMemo, useRef, useState } from 'react'
import { exportFilename } from '@flomo/core'
import { ArchiveDownload, type GitHubVaultSession } from '@flomo/ui'

type Transfer = Awaited<ReturnType<GitHubVaultSession['prepareMediaMigration']>>

export function MediaMigration({ session, onMigrated }: { session: GitHubVaultSession; onMigrated: () => void }) {
  const prepared = useRef<Transfer>()
  const [ready, setReady] = useState(false)
  const [confirmed, confirm] = useState(false)
  const [remove, cleanup] = useState(false)
  const [running, setRunning] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const { memos, trashed } = session.getSnapshot()
  const total = useMemo(() => session.repositoryImageCount(), [session, memos, trashed])

  const run = async () => {
    if (!prepared.current || running || !confirmed) return
    const transfer = prepared.current
    prepared.current = undefined
    setRunning(true)
    setError('')
    setMessage('正在检查存储并校验图片…')
    try {
      const result = await transfer(remove, (done, count) => setMessage('已处理 ' + done + ' / ' + count + ' 张'))
      if (result.failed) {
        setMessage('')
        setError(result.failed + ' 张图片出现版本变化、读写或校验失败。原图和引用均已保留，请核对同步状态和权限后重新备份。')
      } else {
        onMigrated()
        const kept = result.migrated - result.removed
        setMessage('已校验并迁移 ' + result.migrated + ' 张。' +
          (result.removed ? '已清理 ' + result.removed + ' 份仓库副本。' : '') +
          (kept ? '仓库仍保留 ' + kept + ' 份副本。' : ''))
      }
    } catch (cause) {
      setMessage('')
      setError(cause instanceof Error ? cause.message : '迁移失败，请检查同步状态后重试。')
    } finally {
      setRunning(false)
      setReady(false)
      confirm(false)
      cleanup(false)
    }
  }

  return <section className="fl-archive fl-media-move">
    <h3>历史图片迁移</h3>
    <p>{total ? '仓库中有 ' + total + ' 张已引用的图片。下载完整加密备份后，再逐张上传并读回校验。' :
      '没有待迁移的仓库图片。'} 外部网址保持原样。</p>
    {!!total && !running && <>
      <ArchiveDownload label="下载迁移前备份" filename={exportFilename('zip')}
        build={async writer => {
          setReady(false)
          confirm(false)
          cleanup(false)
          setError('')
          setMessage('')
          prepared.current = await session.prepareMediaMigration(writer)
        }} onDownloaded={() => setReady(true)} />
      {ready && <>
        <p><label><input type="checkbox" checked={confirmed} onChange={e => confirm(e.target.checked)} /> 已确认加密备份下载完成</label></p>
        <p><label><input type="checkbox" checked={remove} onChange={e => cleanup(e.target.checked)} /> 同步成功后删除仓库中的图片副本</label></p>
        {remove && <p role="alert">其他设备的旧草稿和历史版本可能仍引用原图。建议保留副本。删除不会清除 Git 历史。</p>}
        <button type="button" className="fl-button fl-button-primary" disabled={!confirmed} onClick={run}>
          {remove ? '确认迁移并清理副本' : '开始迁移并保留副本'}
        </button>
      </>}
    </>}
    {message && <p role="status">{message}</p>}
    {error && <p className="fl-gate-error" role="alert">{error}</p>}
  </section>
}
