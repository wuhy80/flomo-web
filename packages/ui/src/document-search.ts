import type { DocumentHit, SourceRange } from './markdown-document.ts'

export interface SearchRequest {
  value: string
  query: string
  exact: boolean
  regex: boolean
  bounds?: SourceRange
}
export interface Matches { ranges: SourceRange[]; error?: string }

/** Self-contained so a host without module workers (the plug-in) can run
 * the very same matcher. Run user expressions only inside a disposable
 * worker. Limit the result set rather than silently replacing a prefix. */
export function matchSource({ value, query, exact, regex, bounds }: SearchRequest): Matches {
  const ranges: SourceRange[] = []
  if (!query) return { ranges }
  const start = bounds?.at ?? 0
  const text = bounds ? value.slice(start, bounds.end) : value
  const escaped = query.replace(/[.*+?^$()|[\]\\]/g, '\\$&')
  let pattern: RegExp
  try { pattern = new RegExp(regex ? query : escaped, exact ? 'gmu' : 'gimu') }
  catch { return { ranges: [], error: '正则表达式无效，请检查括号和转义。' } }
  for (const match of text.matchAll(pattern)) {
    if (!match[0]) continue
    if (ranges.length >= 20000) return { ranges: [], error: '匹配超过 2 万处，请缩小范围。' }
    const at = start + match.index!
    ranges.push({ at, end: at + match[0].length })
  }
  return { ranges }
}

/** A pattern and the document are data in postMessage, never worker code. */
export function searchPattern(request: SearchRequest, receive: (result: Matches) => void) {
  let worker: Worker | undefined
  let timer: ReturnType<typeof setTimeout>
  const cancel = () => {
    clearTimeout(timer)
    worker?.terminate()
    worker = undefined
  }
  const fail = (error: string) => {
    cancel()
    receive({ ranges: [], error })
  }
  try {
    const script = 'self.onmessage = e => self.postMessage((' + matchSource.toString() + ')(e.data))'
    const url = URL.createObjectURL(new Blob([script], { type: 'text/javascript' }))
    try { worker = new Worker(url) } finally { URL.revokeObjectURL(url) }
    worker.onmessage = e => { cancel(); receive(e.data) }
    worker.onerror = () => fail('无法启动正则查找，请关闭正则后重试。')
    timer = setTimeout(() => fail('表达式用时过长，请简化后重试。'), 700)
    worker.postMessage(request)
  } catch {
    fail('当前环境不支持正则查找，请关闭正则后重试。')
  }
  return cancel
}

export function replaceMatches(value: string, hits: DocumentHit[], text: string) {
  const first = hits.find(h => h.editable)
  if (!first) return null
  let previous = 0
  const pieces: string[] = []
  let size = value.length
  for (const { at, end, editable } of hits) {
    if (!editable) continue
    size += text.length - (end - at)
    if (size > Math.max(4_000_000, value.length * 2)) throw Error('替换后的内容过长，请缩小范围。')
    pieces.push(value.slice(previous, at), text)
    previous = end
  }
  return { next: pieces.join('') + value.slice(previous), caret: first.at + text.length }
}
