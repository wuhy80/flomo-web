/**
 * Public surface of the shared flomo UI.
 *
 * @module @flomo/ui
 */

export { Composer } from './Composer.tsx'
export type { ComposerProps } from './Composer.tsx'

export { Feed } from './Feed.tsx'
export type { FeedProps } from './Feed.tsx'

export { FlomoApp } from './FlomoApp.tsx'
export type { FlomoAppProps } from './FlomoApp.tsx'

export { browserCacheArea } from './cache-area.ts'

export { DEFAULT_APPEARANCE, loadAppearance } from './appearance.ts'
export type { Appearance, LineWidth, ResolvedTheme, ThemePreference } from './appearance.ts'

export { clearTrust, loadTrust, saveTrust, TRUST_DAYS } from './device-trust.ts'
export type { DeviceTrust, TrustArea } from './device-trust.ts'

export { downloadText } from './download.ts'

export { readComposeDeepLink, readShareTarget } from './deep-link.ts'

export { FormatToolsBar } from './FormatTools.tsx'
export { createFormatTools } from './format-tools.ts'
export type { FormatTools, ListKind } from './format-tools.ts'

export { GitHubVaultSession, DEFAULT_AUTOSAVE_MS } from './github-session.ts'
export { Pack as ArchiveDownload } from './ArchiveTools.tsx'
export type { GitHubSessionOptions } from './github-session.ts'

export {
  TableEditor,
  blankTableDraft,
  tableDraftAt,
  useTableTool,
} from './TableEditor.tsx'
export type { TableDraft, TableEditorProps, TableToolDialog } from './TableEditor.tsx'

export { Heatmap, heatLevel } from './Heatmap.tsx'
export type { HeatmapProps } from './Heatmap.tsx'

export { MemoItem } from './MemoItem.tsx'
export type { MemoItemProps } from './MemoItem.tsx'

export { Sidebar } from './Sidebar.tsx'
export type { SidebarProps } from './Sidebar.tsx'

export { StatsModal } from './StatsModal.tsx'
export type { StatsModalProps } from './StatsModal.tsx'

export { TodoView } from './TodoView.tsx'
export { loadTodoView } from './DeferredTodoView.tsx'
export type { TodoHandlers, TodoViewProps } from './TodoView.tsx'

export { GITHUB_TOKEN_URL, describeTokenExpiry, tokenDaysLeft } from './token-status.ts'
export type { TokenExpiry } from './token-status.ts'

export { FLOMO_CSS, STYLE_ELEMENT_ID, injectFlomoStyles } from './styles.ts'

export { UnlockGate } from './UnlockGate.tsx'
export type { UnlockGateProps } from './UnlockGate.tsx'

export { MIN_PASSWORD_LENGTH, canSubmitUnlock, checkNewPassword } from './password-policy.ts'
export type { PasswordRule, PasswordVerdict } from './password-policy.ts'

export { useFlomoSession } from './useFlomoSession.ts'

export { describeError } from './session.ts'
export type { FlomoSession, ImageStats, ImageStatsBucket, SessionSnapshot, SessionStatus, TodoQuickFields } from './session.ts'

export {
  bindShortcuts,
  createKeydownHandler,
  isTypingTarget,
  resolveShortcut,
  useShortcuts,
} from './shortcuts.ts'
export type { ShortcutAction, ShortcutEvent, ShortcutTarget } from './shortcuts.ts'

export { sameView, showsComposer, viewTitle } from './views.ts'
export type { FlomoView } from './views.ts'
