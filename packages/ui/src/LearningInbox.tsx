import { useEffect, useRef, useState } from 'react'
import type { FlomoSession } from './session.ts'
import {
  handleStore, linkKey, inboxName, pickFolder, receiveIssues, learningHints, writeHints, type Inbox,
} from './learning-inbox.ts'

function problem(e: unknown) {
  if (e instanceof DOMException && e.name === 'NotAllowedError') return '需要重新授权。也可以直接导入文章文件。'
  return e instanceof Error ? e.message : '收件失败，请重新选择文件夹。'
}

export function useInbox(session: FlomoSession) {
  const { drafts } = session
  const [id, setId] = useState(() => drafts?.preference<string>(linkKey, '') ?? '')
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  const work = useRef<AbortController>()
  const running = useRef(false)
  const folder = useRef<Inbox>()
  const supported = !!(drafts && pickFolder && globalThis.indexedDB)

  async function collect(input: Inbox | File[], silent = false) {
    if (running.current || !work.current || work.current.signal.aborted) return
    running.current = true
    const signal = work.current.signal
    if (!silent) { setBusy(true); setStatus('正在收取…') }
    try {
      const result = await receiveIssues(session, input, signal)
      if (!result || signal.aborted) return
      const { added, skipped, errors } = result
      if (!silent || added || errors.length) {
        const message = added ? '已归档 ' + added + ' 篇' : skipped ? '相同日期已归档或在回收站' : errors.length ? '未导入' : '已检查，暂无新文章'
        setStatus([message, ...errors.slice(0, 2)].join(' · '))
      }
    } catch (e) { if (!signal.aborted) setStatus(problem(e)) }
    finally {
      if (!signal.aborted) { running.current = false; setBusy(false) }
    }
  }

  useEffect(() => {
    const ctrl = new AbortController()
    work.current = ctrl
    running.current = false
    folder.current = undefined
    setBusy(false)
    const check = async () => {
      if (!id || document.hidden || ctrl.signal.aborted || running.current) return
      try {
        const handle = folder.current ?? await handleStore(id)
        if (ctrl.signal.aborted) return
        if (!handle || handle.name !== inboxName) throw new Error('找不到收件夹，请重新连接。')
        folder.current = handle
        const snapshot = session.getSnapshot()
        if (snapshot.offline || snapshot.error || snapshot.saving || drafts?.tabNotice) return
        await collect(handle, true)
      } catch (e) { if (!ctrl.signal.aborted) setStatus(problem(e)) }
    }
    if (id) {
      void check()
      document.addEventListener('visibilitychange', check)
      window.addEventListener('focus', check)
    }
    const timer = id ? window.setInterval(check, 60000) : undefined
    return () => {
      ctrl.abort()
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', check)
      window.removeEventListener('focus', check)
    }
  }, [id, session])

  async function connect() {
    if (!pickFolder || !drafts) return
    const signal = work.current?.signal
    try {
      const chosen = await pickFolder({ mode: 'read' })
      if (chosen.name !== inboxName) throw new Error('请选择 output 下的 daily-learning 文件夹，避免授权其他目录。')
      if (signal?.aborted) return
      const newId = crypto.randomUUID()
      await handleStore(newId, chosen)
      if (signal?.aborted || !await drafts.savePreference(linkKey, newId)) {
        if (!signal?.aborted) await drafts.savePreference(linkKey, id || null)
        await handleStore(newId, null)
        throw new Error('浏览器无法记住文件夹，请改用导入。')
      }
      setStatus('已连接，解锁后自动收取。')
      setId(newId)
      if (id) await handleStore(id, null)
    } catch (e) {
      if (!signal?.aborted && !(e instanceof DOMException && e.name === 'AbortError')) setStatus(problem(e))
    }
  }

  async function disconnect() {
    work.current?.abort()
    setId('')
    try {
      await drafts?.savePreference(linkKey, null)
      await handleStore(id, null)
      setStatus('已断开。已归档的笔记和本地文章均保留。')
    } catch (e) { setStatus(problem(e)) }
  }

  async function sync() {
    try {
      const target = folder.current
      if (!target) return await connect()
      if (await target.requestPermission({ mode: 'read' }) !== 'granted') throw new Error('未授权读取。')
      await collect(target)
    } catch (e) { setStatus(problem(e)) }
  }

  return { id, folder, status, busy, supported, connect, sync, disconnect, collect }
}

export function InboxControls({ inbox, session }: { inbox: ReturnType<typeof useInbox>; session: FlomoSession }) {
  const [hints, setHints] = useState<ReturnType<typeof learningHints>>()
  const [message, setMessage] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const { busy, id, supported } = inbox

  async function share() {
    try {
      if (!inbox.folder.current || !hints) throw new Error('请先收取一次文章。')
      await writeHints(inbox.folder.current, hints)
      setMessage('已更新本机 profile.json，下一次选题会参考这些线索。')
      setHints(undefined)
    } catch (e) { setMessage(problem(e)) }
  }

  return <section className="lr-inbox" aria-label="收件设置">
    <h3>从 Codex 收取文章</h3>
    <p>每天的文章由 Codex 定时任务生成。{supported
      ? <>选择项目里的 <code>output/daily-learning</code> 文件夹。网页解锁后会自动补收，按日期去重，随笔记加密同步。</>
      : '这个浏览器不支持自动收件，请选择 Codex 生成的 JSON 文件，可一次导入多期。'}</p>
    <div className="lr-actions">
      {supported && (id ? <>
        <button className="fl-button fl-button-primary" disabled={busy} onClick={inbox.sync}>立即收取</button>
        <button className="fl-button" disabled={busy} onClick={inbox.disconnect}>断开连接</button>
      </> : <button className="fl-button fl-button-primary" disabled={busy} onClick={inbox.connect}>连接收件夹</button>)}
      <input ref={input} type="file" aria-label="每日认知 JSON 文件" hidden multiple accept=".json,application/json" onChange={event => {
        const files = Array.from(event.target.files ?? [])
        event.target.value = ''
        if (files.length) void inbox.collect(files)
      }} />
      <button className="fl-button" disabled={busy} onClick={() => input.current?.click()}>导入文章</button>
      {id && <button className="fl-button" onClick={() => {
        setHints(learningHints(session.getSnapshot().memos)); setMessage('')
      }}>预览选题线索</button>}
    </div>
    {id && <p>仅在此浏览器收件。默认只读，不会把笔记发送给 Codex。请只连接自己的学习目录。</p>}
    <p><a className="lr-link" target="_blank" rel="noreferrer" href="https://github.com/wuhy80/flomo-web/blob/main/docs/DAILY-LEARNING.md">查看定时出刊与查重说明 ↗</a></p>
    {id && hints && <div className="lr-hints">
      <h4>允许 Codex 参考哪些内容？</h4>
      <p>来自最近 80 条笔记和日记的标签、双链，以及最近 30 期的概念和难度。点 × 可去掉不想分享的项目。</p>
      <div className="lr-actions">
        {hints.interests.map(word => <button className="lr-chip" key={word} onClick={() =>
          setHints({ ...hints, interests: hints.interests.filter(w => w !== word) })}>{word} ×</button>)}
        {hints.recent.map((r, i) => <button className="lr-chip" key={i} onClick={() =>
          setHints({ ...hints, recent: hints.recent.filter(v => v !== r) })}>{r.concept} {r.rating} ×</button>)}
      </div>
      <p>确认后会覆盖收件夹中的明文 profile.json，供本机定时任务读取。不会写入正文和自测答案。再次更新需手动确认。</p>
      <div className="lr-actions">
        <button className="fl-button fl-button-primary" onClick={share}>写入选题线索</button>
        <button className="fl-button" onClick={() => setHints(undefined)}>取消</button>
      </div>
    </div>}
    {message && <p role="status">{message}</p>}
  </section>
}
