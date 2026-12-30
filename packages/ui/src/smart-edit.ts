import { isInsideFence, markdownLines, stringifyTable } from '@flomo/core'
import { applyChanges, inlineRuns, type Change } from './inline-edit.ts'
import { codeDelimiters } from './format-tools.ts'
import type { KeyEdit } from './format-tools.ts'

const pairs: Record<string, string> = {
  '(': ')', '[': ']', '{': '}', '（': '）', '【': '】', '「': '」', '《': '》', '“': '”', '‘': '’',
  '"': '"', "'": "'", '`': '`',
}

export function pairEdit(value: string, from: number, to: number, key: string): KeyEdit | null {
  if (!(Object.hasOwn(pairs, key) || key === 'Backspace' || Object.values(pairs).includes(key))) return null
  const before = value[from - 1] ?? ''
  const after = value[to] ?? ''
  if (key === 'Backspace' && (from !== to || !before || !after || pairs[before] !== after)) return null
  if (before === '\\' || isInsideFence(value, from)) return null
  if (key === 'Backspace') {
    return { value: value.slice(0, from - 1) + value.slice(to + 1), caret: from - 1 }
  }
  if (from === to && key === after && Object.values(pairs).includes(key)) {
    // Three literal backticks at the beginning of a line start a code block.
    if (key === '`' && before === '`' && (from === 1 || value[from - 2] === '\n')) {
      return { value: value.slice(0, from) + '`' + value.slice(from), caret: from + 1 }
    }
    return { value, caret: from + 1 }
  }
  const close = pairs[key]
  if (!close || (from === to && after && !/[\s，。？！、,.;:)\]}）】」》”’]/.test(after))) return null
  if (from === to && ((key === "'" || key === '"') && /[\w]/.test(before) || key === '`' && before === '`')) return null
  return { value: value.slice(0, from) + key + value.slice(from, to) + close + value.slice(to),
    caret: from + 1, selectionEnd: to + 1 }
}

/** Spreadsheet clipboard format. Quoted cells can contain tabs and line breaks. */
export function sheetRows(raw: string) {
  if (!raw.includes('\t') || raw.length > 250000) return null
  const text = raw.replace(/\r\n?/g, '\n').replace(/\n$/, '')
  const rows = [['']]
  let quoted = false
  let field = ''
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!
    const row = rows.at(-1)!
    if (ch === '"' && (quoted || !field)) {
      if (quoted && text[i + 1] === '"') { field += '"'; i++ }
      else quoted = !quoted
    } else if (!quoted && (ch === '\n' || ch === '\t')) {
      row[row.length - 1] = field
      field = ''
      if (ch === '\n') rows.push([''])
      else row.push('')
      if (rows.length > 2000 || row.length > 100) return null
    } else field += ch
  }
  if (quoted) return null
  const last = rows.at(-1)!
  last[last.length - 1] = field
  if (rows[0]!.length < 2 || !rows.every(r => r.length === rows[0]!.length)) return null
  return rows
}

/** Convert the subset our renderer understands. Never mount clipboard DOM. */
export function richPaste(data: DataTransfer, imageCount = 0): string[] | null {
  const plain = data.getData('text/plain')
  const html = data.getData('text/html')
  const sheet = !imageCount && sheetRows(plain)
  if (sheet && sheet.length > 1 && !/^\s*[-+*]\s/m.test(plain)) return [stringifyTable(sheet[0]!, sheet.slice(1))]
  if (!html || html.length > 4000000) return null
  const template = document.createElement('template')
  template.innerHTML = html
  if (!template.content.querySelector('h1,h2,h3,h4,h5,h6,ul,ol,table,a[href],pre,blockquote,strong,em,code,b,i,del,sup,sub')) return null
  const token = '\u0000'
  let images = 0
  const convert = (node: Node, depth = 0): string => {
    if (node.nodeType === Node.TEXT_NODE) return (node.textContent ?? '').replace(/\s+/g, ' ')
    if (!(node instanceof Element) || depth > 64 || node.matches('script,style,title,head,iframe,object,svg,noscript,template,[hidden]')) return ''
    const tag = node.localName
    if (tag === 'br') return '\n'
    if (tag === 'img') return images++ < imageCount ? '\n' + token + '\n' : ''
    if (tag === 'pre') {
      const raw = node.textContent ?? ''
      // A copied Markdown example can itself contain a triple-backtick block.
      let size = 3
      for (const m of raw.matchAll(/^ {0,3}(`{3,})/gm)) size = Math.max(size, m[1]!.length + 1)
      const fence = '`'.repeat(size)
      return '\n' + fence + '\n' + raw.replace(/\n$/, '') + '\n' + fence + '\n'
    }
    if (tag === 'table') {
      const grid = Array.from(node.querySelectorAll('tr'), r =>
        Array.from(r.children, cell => cell.textContent?.trim() ?? ''))
      const width = Math.max(0, ...grid.map(row => row.length))
      if (!width || width > 100 || grid.length > 2000) return '\n' + (node.textContent ?? '') + '\n'
      const head = Array.from({length: width}, (_, i) => grid[0]![i] ?? '')
      return '\n' + stringifyTable(head, grid.slice(1)) + '\n'
    }
    if (tag === 'ul' || tag === 'ol') {
      const first = Number(node.getAttribute('start')) || 1
      return '\n' + Array.from(node.children).filter(n => n.localName === 'li').map((li, i) => {
        const inside = Array.from(li.childNodes, child => convert(child, depth + 1)).join('').trim()
        return (tag === 'ol' ? (first + i) + '. ' : '- ') + inside.replace(/\n+/g, '\n  ')
      }).join('\n') + '\n'
    }
    const body = Array.from(node.childNodes, n => convert(n, depth + 1)).join('')
    const label = body.trim()
    if (!label) return body
    if (/^h[1-6]$/.test(tag)) return '\n' + '#'.repeat(Number(tag[1])) + ' ' + label + '\n'
    if (tag === 'blockquote') return '\n' + label.replace(/^/gm, '> ') + '\n'
    if (tag === 'p' || tag === 'div' || tag === 'section' || tag === 'article') return '\n' + label + '\n'
    if (tag === 'code' && !label.includes('\n')) {
      const { before, after } = codeDelimiters(label)
      return body.replace(label, () => before + label + after)
    }
    if ((tag === 'sup' || tag === 'sub') && !/[\s^~\[\]\\#]/.test(label)) {
      const marker = tag === 'sup' ? '^' : '~'
      return body.replace(label, () => marker + label + marker)
    }
    const mark = ({ strong: '**', b: '**', i: '*', em: '*', del: '~~', s: '~~' } as Record<string,string>)[tag]
    if (mark && !label.includes('\n') && !label.includes(mark)) return body.replace(label, () => mark + label + mark)
    if (tag === 'a' && !/[\[\]\n]/.test(label)) {
      const url = node.getAttribute('href')?.trim() ?? ''
      if (/^(?:https?:\/\/|#)[^\s<>]+$/i.test(url)) return '[' + label + '](' + url.replaceAll('(', '%28').replaceAll(')', '%29') + ')'
    }
    return body
  }
  const result = Array.from(template.content.childNodes, n => convert(n)).join('').trim()
  if (!result || images !== imageCount || !result.replaceAll(token, '').trim()) return null
  return result.split(token)
}

export function pasteMarkdown(el: HTMLTextAreaElement, data: DataTransfer) {
  if (isInsideFence(el.value, el.selectionStart)) return null
  const text = richPaste(data)?.[0]
  if (!text) return null
  const before = el.value.slice(0, el.selectionStart)
  const after = el.value.slice(el.selectionEnd)
  const block = text.includes('\n') || /^(?:#|>|- |\d+\. )/.test(text)
  const insert = (block && before && !before.endsWith('\n') ? '\n' : '') + text +
    (block && after && !after.startsWith('\n') ? '\n' : '')
  return { value: before + insert + after, caret: before.length + insert.length }
}

type TidyMode = 'chinese' | 'blank' | 'clean'

// Do not re-serialize URLs. Query parameter order, encoding, unknown keys
// and fragments are part of the copied text and may carry application state.
function withoutTracking(url: string) {
  const query = url.indexOf('?')
  const hash = url.indexOf('#')
  if (query < 0 || (hash >= 0 && hash < query) || !/^https?:\/\//i.test(url)) return url
  const params = url.slice(query + 1, hash < 0 ? undefined : hash).split('&')
  if (params.some(p => /^(?:signature|sig|token|x-(?:amz|goog)-signature)=/i.test(p))) return url
  const kept = params.filter(p => !/^(?:utm_[\w-]+|fbclid|gclid|dclid|msclkid|mc_cid|mc_eid)(?:=|$)/i.test(p))
  if (kept.length === params.length) return url
  return url.slice(0, query) + (kept.length ? '?' + kept.join('&') : '') + (hash < 0 ? '' : url.slice(hash))
}

const punctuation: Record<string, string> = { ',': '，', '.': '。', ';': '；', ':': '：', '?': '？', '!': '！' }

function tidyText(changes: Change[], text: string, offset: number, mode: 'clean' | 'chinese') {
  // Preserve ZWJ emoji and script-specific joiners. Only the invisible
  // spaces found in copied web text are removed by the cleanup command.
  const pattern = mode === 'clean' ? /[\u200b\ufeff]+/g
    : /(?<=\p{Script=Han})(?=[A-Za-z0-9])|(?<=[A-Za-z0-9])(?=\p{Script=Han})|(?<=\p{Script=Han})[,.;:!?](?=\p{Script=Han}|\s|$)/gu
  for (const match of text.matchAll(pattern)) {
    const from = offset + match.index!
    const mark = match[0]
    changes.push({ from, to: from + mark.length, text: mode === 'clean' ? '' : mark ? punctuation[mark]! : ' ' })
  }
}

/** A range is exact. A collapsed caret applies the command to all prose in
 * the note. Inspect complete lines even if only part of a line is selected. */
export function tidyMarkdown(value: string, from: number, to: number, mode: TidyMode): KeyEdit | null {
  const start = from === to ? 0 : from
  const end = from === to ? value.length : to
  const changes: Change[] = []
  let blank = false
  for (const { line, offset, literal, table } of markdownLines(value)) {
    if (offset > end) break
    if (literal || table || offset + line.length < start || line.includes('<!--')) {
      blank = false
      continue
    }
    if (mode === 'blank') {
      const empty = !line.trim()
      // Keep a single blank separator and don't cross a selection edge.
      if (empty && blank && offset >= start && offset + line.length <= end) {
        const at = offset + line.length
        if (at < end) changes.push({ from: offset, to: at + 1, text: '' })
        else if (at === value.length && offset > start) changes.push({ from: offset - 1, to: at, text: '' })
      }
      blank = empty && offset >= start
      continue
    }
    for (const run of inlineRuns(line, offset)) {
      if (run.type === 'text') {
        // Unknown relative links are plain text to our tokenizer. Don't
        // accidentally add spaces to paths used by another Markdown tool.
        if (/\[[^\]\n]*\]\(/.test(value.slice(run.from, run.to))) continue
        const a = Math.max(start, run.from)
        const b = Math.min(end, run.to)
        if (b > a) tidyText(changes, value.slice(a, b), a, mode)
      } else if (mode === 'clean' && (run.type === 'url' || run.type === 'mdlink')) {
        const stop = run.to - Number(run.type === 'mdlink')
        const at = run.url ? stop - run.url.length : run.from
        if (at < start || stop > end) continue
        const url = value.slice(at, stop)
        // Browsers can copy a zero-width break after a URL without a normal
        // space. Don't let the final tracking field swallow the next sentence.
        const [head, ...after] = url.split(/[\u200b\ufeff]+/)
        const address = withoutTracking(head!)
        const suffix = after.join('')
        const gap = suffix && run.type === 'url' && address !== head ? ' ' : ''
        const cleaned = address + gap + suffix
        if (url !== cleaned) changes.push({ from: at, to: stop, text: cleaned })
      }
    }
  }
  return applyChanges(value, from, to, changes)
}

export function cleanPaste(text: string) {
  return tidyMarkdown(text, 0, 0, 'clean')?.value ?? text
}
