import { memo, useCallback, useEffect, useState } from 'react'
import { BlockPreview } from './BlockPreview.tsx'
import type { ReactNode } from 'react'
import type { highlight } from './highlight.ts'

type Tree = NonNullable<ReturnType<typeof highlight>>

function colored(nodes: Tree['children']): ReactNode {
  return nodes.map((node, index) => {
    if (node.type === 'text') return node.value
    if (node.type !== 'element') return null
    const names = node.properties.className
    const kind = Array.isArray(names) ? String(names[0]).replace(/^hljs-/, '') : undefined
    return <span key={index} data-syntax={kind}>{colored(node.children)}</span>
  })
}

/** Always show the original text immediately. Highlighting is a separate
 * on-demand bundle, so an offline first view can still read and copy code. */
export const CodeBlock = memo(function CodeBlock({ code, language }: { code: string; language: string }) {
  const [result, setResult] = useState<{ code: string; language: string; tree: Tree }>()
  const [notice, setNotice] = useState('')
  const [source, setSource] = useState(false)
  const [failure, setFailure] = useState<{ code: string; language: string }>()
  const failed = failure?.code === code && failure.language === language
  const fallback = useCallback(() => setFailure({ code, language }), [code, language])
  const kind = language.trim().split(/\s+/)[0]!.toLowerCase()
  const visual = ['mermaid', 'math', 'tex', 'latex'].includes(kind)
  useEffect(() => { setSource(false) }, [language, code])
  const tree = result?.code === code && result.language === language ? result.tree : undefined
  useEffect(() => {
    if (visual || !code || code.length > 50000) return
    let obsolete = false
    void import('./highlight.ts').then(({ highlight }) => {
      if (obsolete) return
      const next = highlight(code, language)
      if (next) setResult({ code, language, tree: next })
    }).catch(() => { /* Keep the raw code for unavailable or invalid grammars. */ })
    return () => { obsolete = true }
  }, [code, language, visual])
  useEffect(() => {
    if (!notice) return
    const id = setTimeout(() => setNotice(''), 2300)
    return () => clearTimeout(id)
  }, [notice])
  const label = language.split(/\s+/)[0] || tree?.data?.language || 'text'
  return <div className="fl-code-wrap">
    <div className="fl-code-head" onMouseDown={(e) => e.preventDefault()}>
      <span>{label}</span>
      {visual && (failed ? <small>无法预览，已保留源码</small> :
        <button type="button" onClick={() => setSource(!source)}>{source ? '预览' : '源码'}</button>)}
      <button type="button" aria-label="复制代码" onClick={async (e) => {
        e.stopPropagation()
        try {
          await navigator.clipboard.writeText(code)
          setNotice('已复制')
        } catch { setNotice('请选中代码复制') }
      }}>
        <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" aria-hidden="true">
          <rect x="5" y="5" width="9" height="9" rx="1.5"/><path d="M10.5 3V2H2v8.5h1"/>
        </svg>
        <span aria-live="polite">{notice || '复制'}</span>
      </button>
    </div>
    {visual && !source && !failed ? <BlockPreview code={code} language={kind} onError={fallback} /> :
    <pre className="fl-code" data-language={language || undefined}>
      <code>{tree ? colored(tree.children) : code}</code>
    </pre>}
  </div>
})
