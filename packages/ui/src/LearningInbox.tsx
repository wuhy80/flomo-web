import { useEffect, useRef, useState } from 'react'
import { downloadText } from './download.ts'
import type { FlomoSession } from './session.ts'
import { handleStore, linkKey, inboxName, receiveIssues, learningHints, writeHints, type Inbox } from './learning-inbox.ts'

export function useInbox(session: FlomoSession, active: boolean) {
  const { drafts } = session
  const [id, setId] = useState(() => drafts?.preference<string>(linkKey, '') ?? '')
  const [connected, setConnected] = useState<boolean>()
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  const work = useRef<AbortController>()
  const running = useRef(false)
  const folder = useRef<Inbox>()
  const last = useRef(0)
  const configured = useRef<boolean>()

  async function collect(files?: File[], silent = false) {
    const signal = work.current?.signal
    if (!signal || signal.aborted || running.current) return
    const state = session.getSnapshot()
    if (silent && (document.hidden || state.offline || state.error || state.saving || drafts?.tabNotice)) return
    running.current = true
    setBusy(true)
    last.current = Date.now()
    try {
      if (!files && session.receiveLearning) {
        const cloud = await session.receiveLearning(signal)
        if (signal.aborted) return
        if (!cloud) {
          if (!silent) setStatus('请等笔记同步完成后再试。')
          return
        }
        configured.current = cloud.connected
        setConnected(cloud.connected)
        if (cloud.connected) {
          setStatus(cloud.message || (silent ? '' : '已检查云端，暂无新文章'))
          return
        }
      }
      // Existing users may keep reading an old directory until pairing.
      if (!files && !id) {
        if (!silent) setStatus('尚未配置投递，请先在运行 Codex 的电脑上启用。')
        return
      }
      const input = files ?? folder.current ?? await handleStore(id)
      if (signal.aborted) return
      if (!input || (!Array.isArray(input) && input.name !== inboxName)) throw new Error('找不到旧版目录，请改用导入。')
      if (!Array.isArray(input)) folder.current = input
      const result = await receiveIssues(session, input, signal)
      if (!result || signal.aborted) return
      const { added, updated, skipped, errors } = result
      if (!silent || added || updated || errors.length) {
        const message = added ? '已归档 ' + added + ' 篇' : updated ? '已补充配图' : skipped ? '相同日期已归档或在回收站' : errors.length ? '未导入' : '暂无新文章'
        setStatus([message, ...errors.slice(0, 2)].join(' · '))
      }
    } catch (e) {
      if (!signal.aborted) setStatus(!files && session.receiveLearning
        ? '未能同步每日认知，文章会保留并自动重试。请检查网络和保险库状态。'
        : e instanceof Error ? e.message : '导入失败，请检查文件。')
    } finally {
      if (!signal.aborted) { running.current = false; setBusy(false) }
    }
  }

  useEffect(() => {
    const ctrl = new AbortController()
    work.current = ctrl
    running.current = false
    folder.current = undefined
    setBusy(false)
    const check = () => {
      if (Date.now() - last.current >= 15000) void collect(undefined, true)
    }
    const timer = window.setInterval(() => {
      if (id || configured.current !== false || Date.now() - last.current >= 600000) check()
    }, 60000)
    window.addEventListener('focus', check)
    document.addEventListener('visibilitychange', check)
    void collect(undefined, true)
    return () => {
      ctrl.abort()
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', check)
      window.removeEventListener('focus', check)
    }
  }, [id, session])

  useEffect(() => {
    if (active && !running.current) void collect(undefined, true)
  }, [active])

  async function disconnect() {
    await drafts?.savePreference(linkKey, null)
    await handleStore(id, null)
    setId('')
    setStatus('已移除旧版目录授权，文章仍保留。')
  }

  return { id, folder, connected, status, busy, sync: () => collect(), disconnect, collect }
}

export function InboxControls({ inbox, session }: { inbox: ReturnType<typeof useInbox>; session: FlomoSession }) {
  const [hints, setHints] = useState<ReturnType<typeof learningHints>>()
  const [message, setMessage] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const { busy, id, connected } = inbox

  async function share() {
    if (!hints) return
    try {
      if (inbox.folder.current) {
        await writeHints(inbox.folder.current, hints)
        setMessage('已更新本机 profile.json，下一次选题会参考这些线索。')
      } else if (downloadText('profile.json', JSON.stringify(hints, null, 2), 'application/json')) {
        setMessage('请将 profile.json 保存到运行 Codex 的电脑上项目的 output/daily-learning 目录。')
      }
      setHints(undefined)
    } catch { setMessage('保存失败，请重试。') }
  }

  return <section className="lr-inbox" aria-label="推送设置">
    <h3>{connected ? '已启用加密投递' : '每日认知推送'}</h3>
    <p>{connected ? '每天的图文由 Codex 加密投递。任一设备解锁后自动归档，已有笔记和自测记录随保险库同步。'
      : '在运行 Codex 的电脑配置一次云端投递，解锁后即可自动归档。旧文章也能通过 JSON 导入。'}</p>
    <div className="lr-actions">
      {session.receiveLearning && <button className="fl-button fl-button-primary" disabled={busy} onClick={inbox.sync}>检查更新</button>}
      {id && <button className="fl-button" disabled={busy} onClick={inbox.disconnect}>移除旧版目录授权</button>}
      <input ref={input} type="file" aria-label="每日认知 JSON 文件" hidden multiple accept=".json,application/json" onChange={event => {
        const files = Array.from(event.target.files ?? [])
        event.target.value = ''
        if (files.length) void inbox.collect(files)
      }} />
      <button className="fl-button" disabled={busy} onClick={() => input.current?.click()}>导入文章</button>
      <button className="fl-button" onClick={() => {
        setHints(learningHints(session.getSnapshot().memos)); setMessage('')
      }}>预览选题线索</button>
    </div>
    <p><a className="lr-link" target="_blank" rel="noreferrer" href="https://github.com/wuhy80/flomo-web/blob/main/docs/DAILY-LEARNING.md">查看定时出刊与查重说明 ↗</a></p>
    {hints && <div className="lr-hints">
      <h4>允许 Codex 参考哪些内容？</h4>
      <p>来自最近 80 条笔记和日记的标签、双链，以及最近 30 期的概念和难度。点 × 可去掉不想分享的项目。</p>
      <div className="lr-actions">
        {hints.interests.map(word => <button className="lr-chip" key={word} onClick={() =>
          setHints({ ...hints, interests: hints.interests.filter(w => w !== word) })}>{word} ×</button>)}
        {hints.recent.map((r, i) => <button className="lr-chip" key={i} onClick={() =>
          setHints({ ...hints, recent: hints.recent.filter(v => v !== r) })}>{r.concept} {r.rating} ×</button>)}
      </div>
      <p>线索会存入本机明文 profile.json，包含上面列出的项目。正文和自测答案始终留在保险库。</p>
      <div className="lr-actions">
        <button className="fl-button fl-button-primary" onClick={share}>{inbox.folder.current ? '写入选题线索' : '导出选题线索'}</button>
        <button className="fl-button" onClick={() => setHints(undefined)}>取消</button>
      </div>
    </div>}
    {message && <p role="status">{message}</p>}
  </section>
}
