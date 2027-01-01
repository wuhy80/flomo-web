import { isInsideFence } from '@flomo/core'
import type { EditorDrafts } from './editor-drafts.ts'
import { insertFootnote } from './footnotes.ts'

export interface SlashActions {
  drafts?: EditorDrafts
  table: () => void
  image?: () => void
  createWiki?: (topic: string) => void
  memoId?: string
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
export const templates = [
  { key: 'meeting', name: '会议记录', summary: '讨论要点 · 决定 · 后续行动',
    text: '## {光标}\n\n### 讨论要点\n- \n\n### 决定\n- \n\n### 后续行动\n- [ ] ' },
  { key: 'reading', name: '读书笔记', summary: '摘录 · 理解 · 相关笔记',
    text: '## 《{光标}》\n\n> 摘录\n\n我的理解\n\n相关笔记 ' },
  { key: 'project', name: '项目计划', summary: '目标 · 里程碑 · 风险与应对',
    text: '## {光标}\n\n### 目标\n\n### 里程碑\n- [ ] \n\n### 风险与应对\n- ' },
  { key: 'review', name: '每日复盘', summary: '今日进展 · 收获与反思 · 明日计划',
    text: '## 今日进展\n- {光标}\n\n## 收获与反思\n- \n\n## 明日计划\n- [ ] ' },
]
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

export const commandPreference = 'markdown-command-order'
export interface Usage { favorites: string[]; history: string[] }

/** A bounded history adapts to changing habits. The stored keys do not
 * contain selections, queries or template bodies. */
export function commandUsage(drafts?: Pick<EditorDrafts, 'preference'>): Usage {
  const saved = drafts?.preference<Usage | null>(commandPreference, null)
  const keys = (value: unknown) => Array.isArray(value) ? value.filter(k => typeof k === 'string' && k.length <= 100) : []
  return { favorites: keys(saved?.favorites).slice(0, 128), history: keys(saved?.history).slice(0, 64) }
}

export function rememberCommand(drafts: EditorDrafts | undefined, id: string) {
  if (!drafts) return
  const { favorites, history } = commandUsage(drafts)
  void drafts.savePreference(commandPreference, { favorites, history: [id, ...history.slice(0, 63)] })
}

export function commandRank({ favorites, history }: Usage) {
  const recent = [...new Set(history)].slice(0, 3)
  const counts = new Map<string, number>()
  for (const key of history) counts.set(key, (counts.get(key) ?? 0) + 1)
  return (id: string) => {
    const pinned = favorites.includes(id)
    const order = recent.indexOf(id)
    const times = counts.get(id) ?? 0
    return {
      score: (pinned ? 1000 : 0) + (order >= 0 ? 100 - order : times),
      label: pinned ? '★' : order >= 0 ? '最近' : times >= 2 ? '常用' : '',
    }
  }
}

export const slashId = (key: string) => key.startsWith(':') ? 'custom:' + key.slice(1).toLowerCase() : '/' + key

export function slashOptions(query: string, images: boolean, custom: Snippet[] = [], usage = commandUsage()) {
  const q = query.toLowerCase()
  const rank = (id: string) => id === q ? 2 : id.startsWith(q) ? 1 : 0
  const priority = commandRank(usage)
  const extra = custom.filter(s => s.key.toLowerCase().startsWith(q) || s.name.toLowerCase().includes(q))
    .map(s => ({ text: ':' + s.key, label: s.name, icon: '✎', detail: '/' + s.key }))
  const builtin = commands.filter(([id, label, , , aliases]) => !custom.some(s => s.key.toLowerCase() === id) &&
    (id !== 'image' || images) && (id.startsWith(q) || label.includes(q) || aliases.includes(q)))
    .map(([id, label, icon]) => ({ text: id, label, icon, detail: '/' + id }))
  return [...extra, ...builtin]
    .sort((a, b) => rank(b.detail.slice(1).toLowerCase()) - rank(a.detail.slice(1).toLowerCase())
      || priority(slashId(b.text)).score - priority(slashId(a.text)).score)
    .map(option => {
      const label = priority(slashId(option.text)).label
      return label ? { ...option, detail: label + ' ' + option.detail } : option
    })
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
