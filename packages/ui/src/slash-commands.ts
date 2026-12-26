import { isInsideFence } from '@flomo/core'
import { insertFootnote } from './footnotes.ts'

export interface SlashActions {
  table: () => void
  image?: () => void
}

const commands = [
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

export function slashOptions(query: string, images: boolean) {
  const q = query.toLowerCase()
  const rank = (id: string) => id === q ? 2 : id.startsWith(q) ? 1 : 0
  return commands.filter(([id, label, , , aliases]) =>
    (id !== 'image' || images) && (id.startsWith(q) || label.includes(q) || aliases.includes(q)))
    .map(([id, label, icon]) => ({ text: id, label, icon, detail: '/' + id }))
    .sort((a, b) => rank(b.text) - rank(a.text))
}

export function slashEdit(value: string, caret: number, id: string) {
  const fragment = slashFragment(value, caret)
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
