import type { EditorDrafts } from './editor-drafts.ts'
import { diaryTagOf } from './views.ts'

export const DEFAULT_TEMPLATE = ['今日计划', '工作记录', '学习与思考', '生活与健康', '今日复盘', '明日安排']
  .map((title) => '- ' + title).join('\n')

export interface DiaryTemplate {
  text: string
  automatic: boolean
}

export function diaryTemplate(drafts?: EditorDrafts): DiaryTemplate {
  const saved = drafts?.preference<DiaryTemplate | null>('diary-template', null)
  if (saved && typeof saved.text === 'string' && saved.text.trim()) return saved
  return { text: DEFAULT_TEMPLATE, automatic: false }
}

export function withTemplate(value: string, slot: string, template: string): string {
  const date = '#' + diaryTagOf(slot.slice('diary:'.length))
  return (value.trim() ? value.trimEnd() : date) + '\n' + template.trimEnd()
}
