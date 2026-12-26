import { useEffect, useRef, useState } from 'react'

/** Keep generated SVG in an image document. Diagrams and math run locally,
 * are loaded only for the corresponding fence and always retain the source. */
export function BlockPreview({ code, language, onError }: {
  code: string; language: string; onError: () => void
}) {
  const host = useRef<HTMLSpanElement>(null)
  const [url, setUrl] = useState('')
  useEffect(() => {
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
        if (!closed && host.current) temml.render(code, host.current, {
          displayMode: true, trust: false, throwOnError: true, maxExpand: 400, maxSize: [50, 50],
        })
      }
    }
    void render().catch(() => { if (!closed) onError() })
    return () => {
      closed = true
      if (blob) URL.revokeObjectURL(blob)
    }
  }, [code, language, onError])
  return <span className="fl-block-preview" ref={host}>
    {url && <img src={url} alt="Mermaid 图表" onError={onError} />}
  </span>
}
