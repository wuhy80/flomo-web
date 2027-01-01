import { memo, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { ExportImage } from './export-context.ts'
import { BlockPreview } from './BlockPreview.tsx'
import type { ReactNode } from 'react'
import type { highlight } from './highlight.ts'

const PREVIEW_LINES = 12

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

/** Keep the original newlines in the DOM. CSS counters stay outside both
 * text selection and caret offset calculations, including wrapped lines. */
function numbered(text: string, tree?: Tree) {
  const lines: ReactNode[][] = [[]]
  const append = (part: string, syntax: string[]) => {
    for (const [index, value] of part.split('\n').entries()) {
      if (index > 0) {
        lines.at(-1)!.push('\n')
        lines.push([])
      }
      if (!value) continue
      const line = lines.at(-1)!
      line.push(syntax.reduceRight<ReactNode>((child, kind) =>
        <span data-syntax={kind} key={line.length}>{child}</span>, value))
    }
  }
  const walk = (nodes: Tree['children'], syntax: string[]) => {
    for (const node of nodes) {
      if (node.type === 'text') append(node.value, syntax)
      if (node.type === 'element') {
        const names = node.properties.className
        walk(node.children, Array.isArray(names) ? [...syntax, String(names[0]).replace(/^hljs-/, '')] : syntax)
      }
    }
  }
  if (tree) walk(tree.children, [])
  else append(text, [])
  return lines.map((line, index) => <span key={index} data-code-line="">{line}</span>)
}

/** Always show the original text immediately. Highlighting is a separate
 * on-demand bundle, so an offline first view can still read and copy code. */
export const CodeBlock = memo(function CodeBlock({ code, language, compact, line }: {
  line?: number
  code: string; language: string; compact?: boolean
}) {
  const exporting = useContext(ExportImage)
  const [wrap, setWrap] = useState(false)
  const [numbers, setNumbers] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const [result, setResult] = useState<{ code: string; language: string; tree?: Tree }>()
  const [notice, setNotice] = useState('')
  const [source, setSource] = useState(false)
  const [failure, setFailure] = useState<{ code: string; language: string }>()
  const failed = failure?.code === code && failure.language === language
  const fallback = useCallback(() => setFailure({ code, language }), [code, language])
  const kind = language.trim().split(/\s+/)[0]!.toLowerCase()
  const visual = ['mermaid', 'math', 'tex', 'latex'].includes(kind)
  useEffect(() => { setSource(false); setExpanded(false); setNotice('') }, [language, code])
  const preview = useMemo(() => {
    if (!compact || visual) return null
    let lines = 1
    let end = -1
    for (let i = code.indexOf('\n'); i !== -1; i = code.indexOf('\n', i + 1)) {
      if (lines++ === PREVIEW_LINES) end = i
    }
    return end < 0 ? null : { text: code.slice(0, end), remaining: lines - PREVIEW_LINES }
  }, [compact, visual, code])
  const shown = preview && !expanded ? preview.text : code
  const processed = result?.code === shown && result.language === language
  const tree = processed ? result.tree : undefined
  const rendered = useMemo(() => numbers ? numbered(shown, tree) : tree ? colored(tree.children) : shown,
    [numbers, shown, tree])
  const highlightable = !visual && !!shown && shown.length <= 50000
  useEffect(() => {
    if (!highlightable) return
    let obsolete = false
    void import('./highlight.ts').then(({ highlight }) => {
      if (obsolete) return
      const next = highlight(shown, language)
      if (next || exporting) setResult({ code: shown, language, tree: next ?? undefined })
    }).catch(() => { if (!obsolete && exporting) setResult({ code: shown, language }) })
    return () => { obsolete = true }
  }, [shown, language, highlightable, exporting])
  useEffect(() => {
    if (!notice) return
    const id = setTimeout(() => setNotice(''), 2300)
    return () => clearTimeout(id)
  }, [notice])
  const label = language.split(/\s+/)[0] || tree?.data?.language || 'text'
  return <div className="fl-code-wrap" data-source-line={line} aria-busy={!!exporting && highlightable && !processed || undefined}>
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
      {(!visual || source || failed) && <button type="button" aria-label="自动换行" aria-pressed={wrap}
        title={wrap ? '取消自动换行' : '自动换行'} onClick={() => setWrap(!wrap)}>
        <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4"
          strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M2 3h12M2 7h9a2.5 2.5 0 0 1 0 5H7m2-2-2 2 2 2M2 12h2"/>
        </svg>
      </button>}
      {!exporting && (!visual || source || failed) && <button type="button" aria-label="代码行号"
        title="显示或隐藏行号" aria-pressed={numbers} onClick={() => setNumbers(!numbers)}>行号</button>}
    </div>
    {visual && !source && !failed ? <BlockPreview code={code} language={kind} onError={fallback} /> :
    <pre className="fl-code" data-wrap={wrap} data-numbers={numbers || undefined} data-language={language || undefined}>
      <code>{rendered}</code>
    </pre>}
    {preview && <button type="button" className="fl-code-expand" aria-expanded={expanded}
      onClick={() => setExpanded(!expanded)}>
      {expanded ? '收起代码' : '展开剩余 ' + preview.remaining + ' 行'}
    </button>}
  </div>
})
