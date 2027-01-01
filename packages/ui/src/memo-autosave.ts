import type { EditorDrafts, EditorModeName } from './editor-drafts.ts'
import { trimMemo } from './format-tools.ts'

export const activeMemo = 'active-memo'
export const autoSaveMemo = 'memo-autosave'
export type EditMemo = (id: string, text: string, mode?: EditorModeName, base?: string) => boolean | void

/** Keep at most one pending save per card. The timer belongs to the session so
 * following a link does not lose an edit, and the session checks other tabs
 * before invoking us. Check the live version again in the mutation handler. */
export function scheduleMemoSave(
  drafts: EditorDrafts, id: string, mode: EditorModeName, value: string, original: string,
  edit: EditMemo, committed: (next: string) => void,
) {
  const slot = 'memo:' + id
  const entry = drafts.get(slot)
  if (!entry || entry.submitted || entry.base !== original || entry.value !== value || entry.editorMode && entry.editorMode !== mode) return
  drafts.schedule(slot, () => {
    if (drafts.get(slot) !== entry || drafts.preference<boolean>(autoSaveMemo, true) === false) return
    const text = trimMemo(entry.value)
    if (!text || text === original || edit(id, text, mode, original) === false) return
    drafts.submitted(slot, id, text)
    committed(text)
  })
}

/** Never clear another card's restore marker when two editors are open. */
export function closeActiveMemo(drafts: EditorDrafts | undefined, id: string) {
  if (drafts?.preference<string | null>(activeMemo, null) === id) void drafts.savePreference(activeMemo, null)
}
