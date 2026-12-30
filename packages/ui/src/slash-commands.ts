import { isInsideFence } from '@flomo/core'
import type { EditorDrafts } from './editor-drafts.ts'
import { insertFootnote } from './footnotes.ts'

export interface SlashActions {
  drafts?: EditorDrafts
  table: () => void
  image?: () => void
}

export const commands = [
  ['todo', '待办清单', '☑', '- [ ] ', 'task check 任务'],
  ['h1', '一级标题', 'H1', '# ', '标题1 heading'],
  ['h2', '二级标题', 'H2', '## ', '标题2 heading'],
  ['h3', '三级标题', 'H3', '### ', '标题3 heading'],
  ['ul', '无序列表', '•', '- ', 'bullet list'],
  ['ol', '有序列表', '1.', '1. ', 'number list'],
  ['quote', '引用', '❞', '> ', 'blockquote'],
  ['image', '图片', '▧', '', 'img photo'],
  ['table', '表格', '⊞', '', 'grid'],
  ['code', '代码块', '</>', '```\n\n```\n', 'snippet'],
  ['math', '行内公式', '∑', '$$', 'tex latex 数学'],
  ['mathblock', '块级公式', '∑', '$$\n\n$$\n', 'tex latex 数学 独立公式'],
  ['footnote', '脚注', '⁽¹⁾', '', 'fn 注释'],
  ['tip', '提示块', 'i', '> [!TIP]\n> ', 'callout 提示'],
  ['note', '备注块', 'i', '> [!NOTE]\n> ', 'callout 备注'],
  ['important', '重要提示', '!', '> [!IMPORTANT]\n> ', 'callout 重要'],
  ['warning', '注意事项', '!', '> [!WARNING]\n> ', 'callout 注意'],
  ['caution', '警告块', '!', '> [!CAUTION]\n> ', 'callout 警告'],
  ['success', '完成记录', '✓', '> [!SUCCESS]\n> ', 'callout 完成'],
  ['question', '问题块', '?', '> [!QUESTION]\n> ', 'callout 问题'],
  ['hr', '分割线', '—', '---\n', 'divider 分隔线'],
] as const

/** A slash owns its own line. Paths, tags, dates and code remain ordinary input. */
export function slashFragment(value: string, caret: number) {
  const start = value.lastIndexOf('\n', caret - 1) + 1
  const match = /^([ \t]*)[/／]([\p{L}\d+#-]{0,24})$/u.exec(value.slice(start, caret))
  if (!match || (caret < value.length && value[caret] !== '\n') || isInsideFence(value, caret)) return null
  return { kind: '/' as const, start: start + match[1]!.length, query: match[2]! }
}

export interface Snippet { key: string; name: string; text: string }
export const snippetPreference = 'markdown-snippets'
export function validSnippet({ key, name, text }: Snippet) {
  return typeof key === 'string' && /^[\p{L}\d+#-]{1,24}$/u.test(key) &&
    typeof name === 'string' && !!name.trim() && name.length <= 36 &&
    typeof text === 'string' && !!text.trim() && text.length <= 4000
}
export function snippets(drafts?: Pick<EditorDrafts, 'preference'>): Snippet[] {
  const saved = drafts?.preference<Snippet[]>(snippetPreference, [])
  return Array.isArray(saved) ? saved.filter(s => s && validSnippet(s)).slice(0, 40) : []
}

export function slashOptions(query: string, images: boolean, custom: Snippet[] = []) {
  const q = query.toLowerCase()
  const rank = (id: string) => id === q ? 2 : id.startsWith(q) ? 1 : 0
  const extra = custom.filter(s => s.key.toLowerCase().startsWith(q) || s.name.toLowerCase().includes(q))
    .map(s => ({ text: ':' + s.key, label: s.name, icon: '✎', detail: '/' + s.key }))
  const builtin = commands.filter(([id, label, , , aliases]) => !custom.some(s => s.key.toLowerCase() === id) &&
    (id !== 'image' || images) && (id.startsWith(q) || label.includes(q) || aliases.includes(q)))
    .map(([id, label, icon]) => ({ text: id, label, icon, detail: '/' + id }))
    .sort((a, b) => rank(b.text) - rank(a.text))
  return [...extra, ...builtin]
}

export function slashEdit(value: string, caret: number, id: string, custom: Snippet[] = []) {
  const fragment = slashFragment(value, caret)
  if (fragment && id.startsWith(':')) {
    const snippet = custom.find(s => s.key === id.slice(1))
    if (!snippet) return null
    const offset = snippet.text.indexOf('{光标}')
    const insert = snippet.text.replace('{光标}', '')
    return { value: value.slice(0, fragment.start) + insert + value.slice(caret),
      caret: fragment.start + (offset < 0 ? insert.length : offset) }
  }
  const command = commands.find(([key]) => key === id)
  if (!command || !fragment) return null
  const line = value.lastIndexOf('\n', fragment.start - 1) + 1
  const start = ['ul', 'ol', 'todo', 'image'].includes(id) ? fragment.start : line
  if (id === 'footnote') return insertFootnote(value.slice(0, start) + value.slice(caret), start)
  const template = command[3]
  const insertion = value[caret] === '\n' ? template.replace(/\n$/, '') : template
  return {
    value: value.slice(0, start) + insertion + value.slice(caret),
    caret: start + (id === 'code' ? 4 : id === 'mathblock' ? 3 : id === 'math' ? 1 : insertion.length),
  }
}
