import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { clockOf, dayOf, type Memo } from '@flomo/core'
import { MarkdownBody, type MarkdownBodyProps } from './MarkdownBody.tsx'
import { OutlineReader } from './OutlineView.tsx'
import { ExportImage } from './export-context.ts'
import { downloadBlob } from './download.ts'
import { DIALOG_CSS, DOCUMENT_CSS, SHEET_CSS, fitMath, memoFilename, pictureSource, preparePrint, staticSheet, waitForSheet } from './memo-export.ts'
import type { ExportType, Paper } from './memo-export.ts'
import { memoPng } from './memo-png.ts'

interface Props {
  memo: Pick<Memo, 'content' | 'createdAt' | 'updatedAt' | 'images'>
  fragment?: boolean
  outline: boolean
  readImage?: MarkdownBodyProps['readImage']
  type: ExportType
  close: () => void
}

function Picture({ url, alt, readImage }: { url: string; alt: string; readImage?: Props['readImage'] }) {
  const [source, setSource] = useState<string>()
  useEffect(() => {
    const controller = new AbortController()
    const timer = setTimeout(() => { controller.abort(); setSource('') }, 15000)
    void pictureSource(url, readImage, controller.signal).then(src => {
      if (!controller.signal.aborted) setSource(src)
    }).catch(() => {
      if (!controller.signal.aborted) setSource('')
    }).finally(() => clearTimeout(timer))
    return () => { clearTimeout(timer); controller.abort() }
  }, [url, readImage])
  if (source === undefined) return <span className="fl-media-loading" aria-busy="true">正在加载图片…</span>
  if (!source) return <span className="fl-media-failed">{alt || '图片不可用'}</span>
  return <img className="fl-md-img" src={source} alt={alt} />
}

type Output = { blob?: Blob; pages: number; missing: number }

function shareImage(blob: Blob, name: string) {
  if (typeof navigator.share !== 'function' || typeof navigator.canShare !== 'function') return undefined
  try {
    const data = { files: [new File([blob], name, { type: blob.type })] }
    if (navigator.canShare(data)) return data
  } catch { /* Browser policy can disable file sharing. Saving is still available. */ }
  return undefined
}

export function MemoExport({ memo, outline, readImage, type, close, fragment }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const sheet = useRef<HTMLDivElement>(null)
  const viewport = useRef<HTMLDivElement>(null)
  const staging = useRef<HTMLDivElement>(null)
  const frame = useRef<HTMLIFrameElement>(null)
  const [format, setFormat] = useState(type)
  const [narrow, setNarrow] = useState(true)
  const [paper, setPaper] = useState<Paper>('A4')
  const [date, setDate] = useState(!fragment)
  const [brand, setBrand] = useState(!fragment && type === 'png')
  const [attempt, setAttempt] = useState(0)
  const stamp = date ? memo.createdAt : undefined
  const [output, setOutput] = useState<Output>()
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const png = format === 'png'
  const width = png ? narrow ? 420 : 720 : paper === 'A4' ? 752 : 774

  useLayoutEffect(() => {
    const el = dialog.current!
    el.showModal()
    return () => el.close()
  }, [])
  useLayoutEffect(() => {
    const area = viewport.current!
    const root = sheet.current!
    const size = root.parentElement!
    root.inert = true
    staging.current!.inert = true
    const fit = () => {
      const scale = Math.min(1, (area.clientWidth - 24) / width)
      size.style.width = width * scale + 'px'
      size.style.height = root.offsetHeight * scale + 'px'
      root.style.transform = 'scale(' + scale + ')'
    }
    fit()
    const observer = new ResizeObserver(fit)
    observer.observe(area)
    observer.observe(root)
    return () => observer.disconnect()
  }, [width, attempt, memo.updatedAt])

  useLayoutEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    const root = sheet.current!
    const holder = staging.current!
    const printer = frame.current
    setOutput(undefined)
    setError('')
    setNotice('')
    const prepare = async () => {
      await waitForSheet(root, signal)
      await document.fonts.ready
      signal.throwIfAborted()
      fitMath(root)
      const missing = root.querySelectorAll('.fl-media-failed').length
      const copy = staticSheet(root)
      copy.style.removeProperty('transform')
      copy.inert = false
      if (png) {
        holder.replaceChildren(copy)
        await Promise.all(Array.from(copy.querySelectorAll('img'), img => img.decode()))
        const result = await memoPng(copy, DOCUMENT_CSS, signal)
        if (!signal.aborted) setOutput({ ...result, missing })
      } else {
        await preparePrint(printer!, copy, paper, memoFilename(stamp, 'pdf').slice(0, -4))
        if (!signal.aborted) setOutput({ pages: 0, missing })
      }
    }
    const timer = setTimeout(() => {
      void prepare().catch(reason => {
        if (!signal.aborted) setError(reason instanceof Error ? reason.message : '无法准备导出文件，请重试。')
      }).finally(() => { if (!signal.aborted) holder.replaceChildren() })
    }, 100)
    return () => {
      clearTimeout(timer)
      controller.abort()
      holder.replaceChildren()
    }
  }, [png, width, paper, stamp, brand, attempt, memo, outline, readImage])

  const blob = output?.blob
  const archive = !!output && output.pages > 1
  const name = memoFilename(stamp, archive ? 'zip' : 'png')
  const share = blob && !archive ? shareImage(blob, name) : undefined
  const act = async (action: 'save' | 'copy' | 'share') => {
    setNotice('')
    try {
      if (!png) {
        const win = frame.current?.contentWindow
        if (!win?.print) throw Error()
        win.print()
      } else if (blob) {
        if (action === 'copy') {
          await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })])
          setNotice('长图已复制')
        } else if (action === 'share' && share) await navigator.share(share)
        else if (!downloadBlob(name, blob)) throw Error()
      }
    } catch (reason) {
      if (reason instanceof Error && reason.name === 'AbortError') return
      setNotice(!png ? '无法打开打印窗口，请使用支持打印的浏览器。' :
        action === 'save' ? '下载失败，请重试。' : '当前浏览器无法完成操作，请保存到本机。')
    }
  }
  /* Always the light set: the sheet is printed on white, so the dialog around
     it is too, whatever the page behind it is showing. */
  return <dialog ref={dialog} className="fl-export fl-force-light" aria-label="导出笔记"
    onCancel={event => { event.preventDefault(); close() }}
    onKeyDown={event => event.stopPropagation()}
    onClick={event => { event.stopPropagation(); if (event.target === event.currentTarget) close() }}>
    <style>{DIALOG_CSS + SHEET_CSS}</style>
    <div className="fl-export-panel">
      <header>
        <h2>{fragment ? '分享片段' : '导出笔记'}</h2>
        <div className="fl-export-modes" role="group" aria-label="文件格式">
          <button type="button" aria-pressed={png} onClick={() => setFormat('png')}>长图</button>
          <button type="button" aria-pressed={!png} onClick={() => setFormat('pdf')}>PDF</button>
        </div>
        <button type="button" className="fl-export-close" aria-label="关闭导出" onClick={close}>
          <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="m3 3 10 10M13 3 3 13" stroke="currentColor" strokeWidth="1.5" /></svg>
        </button>
      </header>
      <div className="fl-export-options">
        {png ? <select aria-label="长图宽度" value={narrow ? '420' : '720'} onChange={event => setNarrow(event.target.value === '420')}>
          <option value="420">手机 · 840 px</option>
          <option value="720">阅读 · 1440 px</option>
        </select> : <select aria-label="纸张大小" value={paper} onChange={event => setPaper(event.target.value as Paper)}>
          <option>A4</option><option>Letter</option>
        </select>}
        {!fragment && <label><input type="checkbox" checked={date} onChange={event => setDate(event.target.checked)} />日期</label>}
        <label><input type="checkbox" checked={brand} onChange={event => setBrand(event.target.checked)} />flomo 标识</label>
      </div>
      <div className="fl-export-viewport" ref={viewport} aria-label="笔记预览">
        <div className="fl-export-size">
          <div className="fl-root fl-export-sheet" data-document={png ? 'png' : 'pdf'} key={attempt + ':' + memo.updatedAt} ref={sheet} data-narrow={png && narrow} style={{ width }}>
            <ExportImage.Provider value={Picture}>
              <div className="fl-memo-body">
                {outline ? <OutlineReader content={memo.content} folded={[]} changeFolds={() => {}} readImage={readImage} />
                  : <MarkdownBody content={memo.content} readImage={readImage} />}
              </div>
              {!!memo.images?.length && <div className="fl-export-pictures">{memo.images.map((url, i) =>
                <Picture key={i} url={url} alt="笔记附件" readImage={readImage} />)}</div>}
            </ExportImage.Provider>
            {(date || brand) && <div className="fl-export-stamp">
              {date && <span>{dayOf(memo.createdAt)} · {clockOf(memo.createdAt)}</span>}
              {brand && <strong>flomo</strong>}
            </div>}
          </div>
        </div>
      </div>
      <footer>
        <div className="fl-export-info" role="status" aria-live="polite">
          {error || notice || (!output ? '正在准备笔记…' : !png ? '在打印窗口选择「另存为 PDF」，建议关闭页眉和页脚。'
            : archive ? '已分为 ' + output.pages + ' 张 PNG，将保存为 ZIP。' : '在本机生成，请妥善保管导出的明文文件。')}
          {!!output?.missing && <div>有 {output.missing} 张图片无法读取，已用文字占位。</div>}
        </div>
        <div className="fl-export-actions">
          {(error || !!output?.missing) && <button type="button" className="fl-button" onClick={() => setAttempt(n => n + 1)}>重试</button>}
          {blob && !archive && typeof ClipboardItem !== 'undefined' && typeof navigator.clipboard?.write === 'function' &&
            <button type="button" className="fl-button" onClick={() => void act('copy')}>复制长图</button>}
          {share &&
            <button type="button" className="fl-button" onClick={() => void act('share')}>系统分享</button>}
          <button type="button" className="fl-button fl-button-primary" disabled={!output} onClick={() => void act('save')}>
            {png ? archive ? '保存 ZIP' : '保存长图' : '打印 / 另存为 PDF'}
          </button>
        </div>
      </footer>
    </div>
    <div ref={staging} className="fl-export-staging" aria-hidden="true" />
    {!png && <iframe ref={frame} className="fl-export-print" aria-hidden="true" title="单篇笔记打印内容" tabIndex={-1} />}
  </dialog>
}
