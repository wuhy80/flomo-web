import type { EditorDrafts } from './editor-drafts.ts'
import { diaryTagOf } from './views.ts'

export const DEFAULT_TEMPLATE = ['今日计划', '工作记录', '学习与思考', '生活与健康', '今日复盘', '明日安排']
  .map((title) => '- ' + title).join('\n')

export interface DiaryTemplate {
  text: string
  automatic: boolean
}

export const presets = [
  ['工作日', DEFAULT_TEMPLATE],
  ['周末', '- 今天想做的事\n- 家人和朋友\n- 阅读与运动\n- 周末随想'],
  ['会议纪要', '- 议题\n- 讨论记录\n- 决定\n- 后续行动\n  - [ ] '],
  ['周报', '- 本周成果\n- 问题与风险\n- 下周计划'],
  ['月度复盘', '- 本月目标\n- 完成情况\n- 经验与调整\n- 下月重点'],
  ['项目跟踪', '- 项目目标\n- 当前进展\n- 风险和依赖\n- 下一步'],
] as const

export interface TemplateBook {
  bodies: string[]
  automatic: boolean
  primary: number
  schedule: number[]
}

export function templateBook(drafts?: EditorDrafts): TemplateBook {
  const saved = drafts?.preference<Partial<TemplateBook & DiaryTemplate>>('diary-template', {})
  const valid = (i?: number) => i !== undefined && presets[i] ? i : 0
  return {
    bodies: presets.map(([, text], i) => saved?.bodies?.[i] || (!i && saved?.text) || text),
    automatic: saved?.automatic === true,
    primary: valid(saved?.primary),
    schedule: Array.from({ length: 7 }, (_, i) => {
      const slot = saved?.schedule?.[i]
      return slot === undefined || slot < 0 ? -1 : valid(slot)
    }),
  }
}

export function templateIndex(book: TemplateBook, day: string) {
  const slot = book.schedule[new Date(day + 'T12:00:00').getDay()] ?? -1
  return slot >= 0 ? slot : book.primary
}

export function diaryTemplate(drafts: EditorDrafts | undefined, day = ''): DiaryTemplate {
  const book = templateBook(drafts)
  return { text: book.bodies[templateIndex(book, day)]!, automatic: book.automatic }
}

export function withTemplate(value: string, slot: string, template: string): string {
  const date = '#' + diaryTagOf(slot.slice('diary:'.length))
  return (value.trim() ? value.trimEnd() : date) + '\n' + template.trimEnd()
}
