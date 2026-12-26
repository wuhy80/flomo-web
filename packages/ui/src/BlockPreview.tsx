import { useContext, useEffect, useRef, useState } from 'react'
import { ExportImage } from './export-context.ts'

/** Avoid loading a renderer for every matching note in the vault at unlock.
 * Keep the source available until its preview is close to being visible. */
function useNearPreview() {
  const root = useRef<HTMLSpanElement>(null)
  const exporting = useContext(ExportImage)
  const [near, setNear] = useState(!!exporting || typeof IntersectionObserver === 'undefined')
  useEffect(() => {
    if (near || !root.current) return
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) {
        observer.disconnect()
        setNear(true)
      }
    }, { rootMargin: '400px' })
    observer.observe(root.current)
    return () => observer.disconnect()
  }, [near])
  return { root, near, exporting: !!exporting }
}

async function renderMath(code: string, element: HTMLSpanElement, displayMode: boolean, cancelled: () => boolean) {
  if (code.length > 6000) throw new Error('公式过长')
  const { default: temml } = await import('temml')
  if (cancelled()) return
  temml.render(code, element, {
    displayMode, trust: false, throwOnError: true, maxExpand: 400, maxSize: [50, 50],
  })
}

export function InlineMath({ code }: { code: string }) {
  const { root, near } = useNearPreview()
  const host = useRef<HTMLSpanElement>(null)
  const [rendered, setRendered] = useState('')
  const [failed, setFailed] = useState('')
  useEffect(() => {
    if (!near || !host.current) return
    let closed = false
    void renderMath(code, host.current, false, () => closed)
      .then(() => { if (!closed) setRendered(code) })
      .catch(() => { if (!closed) setFailed(code) })
    return () => { closed = true }
  }, [near, code])
  const source = '$' + code + '$'
  return <span className="fl-inline-math" ref={root} title={source} aria-busy={near && rendered !== code && failed !== code || undefined}>
    {rendered !== code && source}<span ref={host} hidden={rendered !== code} />
  </span>
}

/** Keep generated SVG in an image document. Diagrams and math run locally,
 * are loaded only for the corresponding fence and always retain the source. */
export function BlockPreview({ code, language, onError }: {
  code: string; language: string; onError: () => void
}) {
  const host = useRef<HTMLSpanElement>(null)
  const { root, near, exporting } = useNearPreview()
  const [url, setUrl] = useState('')
  const [ready, setReady] = useState(false)
  useEffect(() => {
    setReady(false)
    if (!near) return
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
        if (!host.current) return
        await renderMath(code, host.current, true, () => closed)
        if (closed) return
        setReady(true)
      }
    }
    void render().catch(() => { if (!closed) onError() })
    return () => {
      closed = true
      if (blob) URL.revokeObjectURL(blob)
    }
  }, [code, language, onError, near])
  return <>
    {!ready && <pre className="fl-code" aria-busy="true">
      <small ref={root} role="status">正在加载预览…</small>{'\n'}<code>{code}</code>
    </pre>}
    <span className="fl-block-preview" data-tex={exporting && language !== 'mermaid' ? code : undefined}
      style={ready ? undefined : { display: 'none' }}>
      {language === 'mermaid'
        ? url && <img src={url} alt="Mermaid 图表" onLoad={() => setReady(true)} onError={onError} />
        : <span ref={host} />}
    </span>
  </>
}
