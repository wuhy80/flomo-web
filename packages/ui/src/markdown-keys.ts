import type { EditorDrafts } from './editor-drafts.ts'

export const formatActions = [
  ['bold', '加粗', '**', '**', 'B'],
  ['italic', '斜体', '*', '*', 'I'],
  ['underline', '下划线', '<u>', '</u>', 'U'],
  ['strike', '删除线', '~~', '~~', 'Shift+X'],
  ['mark', '高亮', '==', '==', 'Shift+H'],
  ['wiki', '双链', '[[', ']]', ''],
  ['code', '行内代码', '`', '`', 'E'],
  ['math', '行内公式', '$', '$', ''],
  ['sup', '上标', '^', '^', ''],
  ['sub', '下标', '~', '~', ''],
] as const

export type FormatName = typeof formatActions[number][0]
export type KeyMap = Record<FormatName, string>
export const defaultKeys = Object.fromEntries(formatActions.map(a => [a[0], a[4]])) as KeyMap
export const preferenceKey = 'markdown-keys'

// Keep clipboard, selection, undo, find/replace and app search available.
const reserved = new Set(['S', 'A', 'C', 'V', 'X', 'Y', 'Z', 'F', 'H', 'K', 'Shift+K', 'Shift+Z', 'Shift+V',
  'N', 'O', 'T', 'W', 'R', 'L', 'Shift+N', 'Shift+T', 'Shift+W', 'Shift+R'])

export function formatKey(event: Pick<KeyboardEvent, 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey' | 'key'>) {
  if ((!event.ctrlKey && !event.metaKey) || event.altKey || !/^[a-z]$/i.test(event.key)) return ''
  const key = (event.shiftKey ? 'Shift+' : '') + event.key.toUpperCase()
  return reserved.has(key) ? '' : key
}

export function markdownKeys(drafts?: Pick<EditorDrafts, 'preference'>): KeyMap {
  const saved = drafts?.preference<Partial<KeyMap> | null>(preferenceKey, null)
  if (!saved || typeof saved !== 'object') return defaultKeys
  const keys = { ...defaultKeys }
  const used = new Set<string>()
  for (const [id] of formatActions) {
    // Save and Quick Switcher own these keys now. Preserve other shortcuts.
    const key = saved[id] === 'S' || saved[id] === 'O' ? '' : saved[id] ?? defaultKeys[id]
    if (typeof key !== 'string' || (key && (!/^(Shift\+)?[A-Z]$/.test(key) || used.has(key) || reserved.has(key)))) {
      return defaultKeys
    }
    keys[id] = key
    if (key) used.add(key)
  }
  return keys
}

export function keyTitle(label: string, key: string) {
  return key ? label + ' (Ctrl/Cmd+' + key + ')' : label
}
