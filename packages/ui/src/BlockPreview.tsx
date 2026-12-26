import { useEffect, useRef, useState } from 'react'
import type { Memo } from '@flomo/core'

/** Warm only renderers used by this vault. Nothing from the note is sent. */
export function warmPreviews(memos: readonly Memo[]) {
  const warm = () => {
    if (memos.some(m => /^```\s*mermaid\b/im.test(m.content))) void import('beautiful-mermaid').catch(() => {})
    if (memos.some(m => /^```\s*(?:math|tex|latex)\b/im.test(m.content))) void import('temml').catch(() => {})
  }
  if (typeof requestIdleCallback === 'function') {
    const id = requestIdleCallback(warm)
    return () => cancelIdleCallback(id)
  }
  const id = setTimeout(warm, 2000)
  return () => clearTimeout(id)
}

/** Keep generated SVG in an image document. Diagrams and math run locally,
 * are loaded only for the corresponding fence and always retain the source. */
export function BlockPreview({ code, language, onError }: {
  code: string; language: string; onError: () => void
}) {
  const host = useRef<HTMLSpanElement>(null)
  const [url, setUrl] = useState('')
  const [ready, setReady] = useState(false)
  useEffect(() => {
    setReady(false)
    let closed = false
    let blob = ''
    const render = async () => {
      if (language === 'mermaid') {
        if (code.length > 12000 || code.split('\n').length > 180 ||
          !/^(?:graph|flowchart|sequenceDiagram|stateDiagram(?:-v2)?|classDiagram|erDiagram|xychart(?:-beta)?)\b/i.test(code.trim())) return onError()
        const { renderMermaidSVG } = await import('beautiful-mermaid')
        if (closed) return
        const svg = renderMermaidSVG(code, { bg: '#fafcfb', fg: '#254438', font: 'sans-serif' })
        blob = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }))
        setUrl(blob)
      } else {
        if (code.length > 6000) return onError()
        const { default: temml } = await import('temml')
        if (closed || !host.current) return
        temml.render(code, host.current, {
          displayMode: true, trust: false, throwOnError: true, maxExpand: 400, maxSize: [50, 50],
        })
        setReady(true)
      }
    }
    void render().catch(() => { if (!closed) onError() })
    return () => {
      closed = true
      if (blob) URL.revokeObjectURL(blob)
    }
  }, [code, language, onError])
  return <>
    {!ready && <pre className="fl-code" aria-busy="true">
      <small role="status">正在加载预览…</small>{'\n'}<code>{code}</code>
    </pre>}
    <span className="fl-block-preview" style={ready ? undefined : { display: 'none' }}>
      {language === 'mermaid'
        ? url && <img src={url} alt="Mermaid 图表" onLoad={() => setReady(true)} onError={onError} />
        : <span ref={host} />}
    </span>
  </>
}
