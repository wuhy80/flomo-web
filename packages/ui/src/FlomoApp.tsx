/**
 * The flomo shell: sidebar, capture box, feed, and the review views.
 *
 * This component is deliberately backend-agnostic. It renders whatever
 * {@link FlomoSession} it is handed, which is what lets the identical UI run as
 * a standalone web app and as a panel inside the DeepSeek Harness.
 *
 * @module @flomo/ui/FlomoApp
 */

import type * as React from 'react'
import { memo, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'

import {
  activeTodoCount,
  compileMemoSearch,
  backlinks,
  dailyReview,
  dayOf,
  exportFilename,
  flattenTodos,
  lessonDay,
  memosToJson,
  memosToMarkdown,
  outgoingLinks,
  resolveLinkTarget,
  wikiDestination,
  searchMemos,
} from '@flomo/core'
import { readNodeRef } from '@flomo/core'
import type { Memo } from '@flomo/core'
import type { Destination } from './journal.ts'
import { JournalView, journalState, RandomView } from './JournalView.tsx'
import { useActivity } from './useActivity.ts'
import { VaultBackup } from './ArchiveTools.tsx'

import { NoteActionsContext, SyncContext, type NoteActions } from './EditorSafety.tsx'
import { Composer } from './Composer.tsx'
import { DraftView } from './DraftView.tsx'
import { EditorViewport } from './EditorViewport.tsx'
import { ExtractBranch } from './OutlineEditor.tsx'
import { RecycleBin, TabNotice } from './RecycleBin.tsx'
import { WikiPreview } from './WikiPreview.tsx'
import { diaryContent, memoEditorMode } from './editor-drafts.ts'
import type { EditorModeName } from './editor-drafts.ts'
import { ModeChoices } from './EditorMode.tsx'
import { diaryTemplate, withTemplate } from './outline-settings.ts'
import { readComposeDeepLink, readMemoDeepLink, readShareTarget } from './deep-link.ts'
import { loadReviewScope, saveReviewScope } from './review-scope.ts'
import type { ReviewScope } from '@flomo/core'
import { downloadText } from './download.ts'
import { Feed } from './Feed.tsx'
import { SearchHelp } from './FeedSearch.tsx'
import { loadPageSize, MIN_PAGE_SIZE, readPage, savePageSize } from './feed-pages.ts'
import { Sidebar as SidebarView } from './Sidebar.tsx'
import { ReleaseNotes, releaseVersion, type DailyRelease } from './ReleaseNotes.tsx'
import { DeferredLearning } from './DeferredLearning.tsx'
import { DeferredTodoView } from './DeferredTodoView.tsx'
import { deferredView } from './deferredView.tsx'
import { useTodoReminders } from './useTodoReminders.ts'
import { MarkdownKeySettings } from './MarkdownKeySettings.tsx'
import { AiContext, AiSettings, useAiPreferences } from './AiPreferences.tsx'
import { loadMemoEditLayout } from './memo-edit-layout.ts'
import { MemoEditSettings } from './MemoEditSettings.tsx'
import { ReadingView } from './ReadingView.tsx'
import { needsOutline, outlineOf } from './outline.ts'
import { AppearanceSettings } from './AppearanceSettings.tsx'
import { applyAppearance } from './appearance.ts'
import { useAppearance } from './useAppearance.ts'
import { ConflictNotice } from './ConflictNotice.tsx'
import { SyncStatus, syncLabel, useCloudSync } from './SyncStatus.tsx'
import { useWorkspace } from './useWorkspace.ts'
import { useNoteTabs } from './useNoteTabs.ts'
import { QuickSwitcher, ReferencePanel, SplitHandle, TabShelf } from './NoteTabs.tsx'
import { UnlockGate } from './UnlockGate.tsx'
import { DeviceTrustSettings } from './DeviceTrustSettings.tsx'
import { injectFlomoStyles } from './styles.ts'
import { GITHUB_TOKEN_URL, describeTokenExpiry } from './token-status.ts'
import { useFlomoSession } from './useFlomoSession.ts'
import { useShortcuts } from './shortcuts.ts'
import type { ShortcutAction } from './shortcuts.ts'
import {
  countDiaryDays,
  decodeViewParam,
  diaryDayOf,
  diaryFor,
  encodeViewParam,
  showsComposer,
  sameView,
  viewTitle,
  diaryTagOf,
} from './views.ts'
import type { FlomoView } from './views.ts'
import type { FlomoSession, UnlockOptions } from './session.ts'

const Sidebar = memo(SidebarView)

// Reached through a deliberate click, never on the first screen: fetched the
// first time they are shown rather than shipped to every visitor up front.
const HeatmapView = deferredView(() => import('./HeatmapView.tsx'), (module) => module.HeatmapView, '热力图')
const InsightView = deferredView(() => import('./InsightView.tsx'), (module) => module.InsightView, '洞察')
const TagManager = deferredView(() => import('./TagManager.tsx'), (module) => module.TagManager, '标签管理')
const LinkTools = deferredView(() => import('./LinkTools.tsx'), (module) => module.LinkTools, '双链管理')

function NoteLinks(props: React.ComponentProps<typeof LinkTools>) {
  const [open, setOpen] = useState(false)
  // A closed <details> slows native textarea edits in Chromium even when
  // the panel is empty. Mount its contents only while the button is expanded.
  return <div className="fl-link-tools">
    <button type="button" className="fl-link-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"
        strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m6 3 5 5-5 5" /></svg>
      双链管理
    </button>
    {open && <LinkTools {...props} />}
  </div>
}

export interface FlomoAppProps {
  /** The data backend. */
  session: FlomoSession
  /** Version history bundled by the web host. */
  releases?: readonly DailyRelease[]
  /** Brand text in the sidebar and gate. */
  brand?: string
  /** Hide the settings row when the host owns configuration. */
  showSettings?: boolean
  /** Extra settings content supplied by the host (general tab). */
  renderSettingsExtra?: () => React.ReactNode
  /**
   * Host-supplied image handling, shown on its own settings tab: object-storage
   * configuration, migration and recompression live here in the web app. Absent
   * on hosts that do not own their media, where the tab disappears too.
   */
  renderMediaSettings?: () => React.ReactNode
  /**
   * Rendered when the backend has no repository configured yet.
   *
   * A browser session is always constructed *with* a repository, so only a
   * host-owned session can be unconfigured. The DSH panel supplies the
   * connection form here.
   */
  renderUnconfigured?: () => React.ReactNode
  /**
   * Forget this browser's connection and return to the host's first-run form.
   *
   * Supplied by the web shell, whose connection lives in `localStorage`; the DSH
   * panel owns its connection on the host side and leaves it undefined, which
   * hides the button.
   */
  onResetConnection?: () => void
  /** ISO date (`YYYY-MM-DD`) the PAT expires on, when the host recorded one. */
  tokenExpiresAt?: string | null
  /**
   * Open the host's connection form, so a token banner can offer a one-click
   * route to re-entering the credentials. Omit to hide that button.
   */
  onEditConnection?: () => void
  /** Inject the stylesheet on mount. */
  injectStyles?: boolean
  /**
   * How navigation is remembered. `'hash'` mirrors the main column into the
   * URL hash (`#view=todo`), so TODO/全部/标签 can be bookmarked and reentered
   * directly; `'memory'` (the default) keeps the host page's URL untouched.
   */
  routing?: 'hash' | 'memory'
}

/**
 * Format a save timestamp for the status strip.
 * @param iso - ISO timestamp, or null when nothing has been saved yet.
 * @returns a short label.
 */
function savedLabel(iso: string | null): string {
  if (!iso) return '尚未保存'
  const d = new Date(iso)
  const hh = String(d.getHours()).padStart(2, '0')
  const mm = String(d.getMinutes()).padStart(2, '0')
  return `已保存 ${hh}:${mm}`
}

/** The views the column title's dropdown offers, in flomo's order. */
const VIEW_MENU: Array<{ kind: 'todo' | 'all' | 'drafts' | 'review' | 'journal' | 'learning' | 'random' | 'updates' | 'settings'; label: string }> = [
  { kind: 'todo', label: 'TODO' },
  { kind: 'all', label: '全部笔记' },
  { kind: 'drafts', label: '草稿' },
  { kind: 'journal', label: '日记回顾' },
  { kind: 'review', label: '每日回顾' },
  { kind: 'learning', label: '每日认知' },
  { kind: 'random', label: '随机漫步' },
  { kind: 'updates', label: '版本更新' },
  { kind: 'settings', label: '设置' },
]

/**
 * The application shell.
 * @param props - the session and presentation options.
 * @returns the app element.
 */
export function FlomoApp({
  session,
  releases,
  brand = 'flomo',
  showSettings = true,
  renderSettingsExtra,
  renderMediaSettings,
  renderUnconfigured,
  onResetConnection,
  tokenExpiresAt = null,
  /**
   * How navigation is remembered. `'hash'` mirrors the main column into the
   * URL hash (`#view=todo`), so TODO/全部/标签 can be bookmarked and reentered
   * directly; `'memory'` (the default) keeps the host page's URL untouched.
   */
  routing = 'memory',
  onEditConnection,
  injectStyles = true,
}: FlomoAppProps): React.ReactElement {
  const snapshot = useFlomoSession(session)
  const savedDrafts = useSyncExternalStore(
    session.drafts?.subscribe ?? (() => () => {}),
    session.drafts?.savedDrafts ?? (() => undefined),
    () => undefined,
  )
  const preview = !!snapshot.preview
  useTodoReminders(snapshot.todos, snapshot.status === 'unlocked' && !preview)
  const [view, setViewState] = useState<FlomoView>(() => {
    const memoId = typeof location === 'undefined' ? null : readMemoDeepLink(location.hash)
    if (memoId) return { kind: 'focus', id: memoId }
    if (routing === 'hash' && typeof location !== 'undefined') {
      const params = new URLSearchParams(location.hash.slice(1))
      const fromHash = decodeViewParam(params.get('view'))
      if (fromHash !== null) return fromHash
    }
    return { kind: 'all' }
  })
  const [query, setQuery] = useState('')
  // The box shows `query` at once; the list follows at lower priority. Searching
  // runs over every memo, and doing that in the same render as the keystroke
  // made typing lag on a large vault. Until the deferred value catches up the
  // list is one keystroke behind, which is what the eye expects anyway.
  const deferredQuery = useDeferredValue(query)
  const expression = useMemo(() => compileMemoSearch(deferredQuery), [deferredQuery])
  const [locator, setLocator] = useState<Destination>()
  const [journal, setJournal] = useState(() => journalState())
  const [fromJournal, setFromJournal] = useState(false)
  useEffect(() => {
    if (snapshot.status !== 'unlocked') { setQuery(''); setJournal(journalState()); setFromJournal(false); setLocator(undefined) }
  }, [snapshot.status])
  const [pageSize, setPageSize] = useState(loadPageSize)
  const [page, setPage] = useState(() => routing === 'hash' && typeof location !== 'undefined'
    ? readPage(new URLSearchParams(location.hash.slice(1)).get('page')) : 1)

  const workspaceDrafts = routing === 'hash' && snapshot.status === 'unlocked' && !preview ? session.drafts : undefined
  const { root, resumeMemoId } = useWorkspace(
    workspaceDrafts,
    view, page, !!query.trim(), setViewState, setPage,
  )

  useCloudSync(session, snapshot, encodeViewParam(view) + '/' + page)
  // Search terms and search-result pages stay local. Ordinary list pages can
  // be bookmarked, refreshed and revisited with the browser's Back button.
  // Stable, because the feed is handed it inside a memoised object.
  const changePage = useCallback((next: number, size: number, replace = false): void => {
    if (size !== pageSize) {
      setPageSize(size)
      savePageSize(size)
    }
    setPage(next)
    if (routing !== 'hash' || query.trim()) return
    const params = new URLSearchParams(location.hash.slice(1))
    if (next > 1) params.set('page', String(next))
    else params.delete('page')
    const hash = `#${params.toString()}`
    if (location.hash === hash) return
    if (replace) history.replaceState(null, '', hash)
    else location.hash = hash
  }, [pageSize, routing, query])

  const changeSearch = (text: string): void => {
    setQuery(text)
    setPage(1)
    if (routing !== 'hash') return
    const params = new URLSearchParams(location.hash.slice(1))
    if (params.has('page')) {
      params.delete('page')
      history.replaceState(null, '', `#${params.toString()}`)
    }
  }

  // Hash-mirroring navigation: every view change is written into the `view`
  // parameter alongside any deep-link params already in the hash, so
  // TODO/全部/标签/日记 are addressable and bookmarkable. Browser
  // back/forward and hand-edited URLs flow back through `hashchange`.
  const viewRef = useRef(view)
  viewRef.current = view
  const setView = useCallback((next: FlomoView): void => {
    setViewState(next)
    setPage(1)
    if (routing !== 'hash' || typeof location === 'undefined') return
    const params = new URLSearchParams(location.hash.slice(1))
    params.delete('page')
    const value = encodeViewParam(next)
    if (value === null) params.delete('view')
    else params.set('view', value)
    const nextHash = `#${params.toString()}`
    if (window.location.hash !== nextHash) window.location.hash = nextHash
  }, [routing])
  const selectView = useCallback((next: FlomoView) => {
    setView(next)
    setQuery('')
  }, [setView])

  useEffect(() => {
    if (routing !== 'hash') return
    const onHashChange = (): void => {
      const params = new URLSearchParams(window.location.hash.slice(1))
      const raw = params.get('view')
      const parsed = raw !== null ? decodeViewParam(raw) : { kind: 'all' as const }
      if (parsed === null) return
      setPage(readPage(params.get('page')))
      setQuery('')
      setViewState((prev) => (sameView(prev, parsed) ? prev : parsed))
    }
    window.addEventListener('hashchange', onHashChange)
    return () => window.removeEventListener('hashchange', onHashChange)
  }, [routing])

  // First paint mirrors the initial view into the URL without adding a
  // history entry, keeping other deep-link params (memo/compose) intact.
  useEffect(() => {
    if (routing !== 'hash' || typeof window === 'undefined') return
    const params = new URLSearchParams(window.location.hash.slice(1))
    const value = encodeViewParam(viewRef.current)
    if (value === null) params.delete('view')
    else params.set('view', value)
    history.replaceState(null, '', `#${params.toString()}`)
  }, [routing])

  const [composeToken, setComposeToken] = useState(0)
  const [importMessage, setImportMessage] = useState<string | null>(null)
  const [menuOpen, setMenuOpen] = useState(false)
  const [trash, setTrash] = useState(false)
  const openTrash = useCallback(() => setTrash(true), [])
  const ai = useAiPreferences(snapshot.status === 'unlocked' && !preview ? session : undefined)
  const [memoEditLayout, setMemoEditLayout] = useState(loadMemoEditLayout)
  /** Which settings tab is showing; only ever set by clicking a tab button. */
  const [settingsTab, setSettingsTab] = useState<'general' | 'appearance' | 'media' | 'tags'>('general')
  const hasTagManager = session.addTag !== undefined && session.removeTag !== undefined
  const settingsTabs: Array<{ id: 'general' | 'appearance' | 'media' | 'tags'; label: string }> = [
    { id: 'general', label: '通用' },
    { id: 'appearance', label: '外观' },
    ...(renderMediaSettings !== undefined ? [{ id: 'media' as const, label: '图片处理' }] : []),
    ...(hasTagManager ? [{ id: 'tags' as const, label: '标签管理' }] : []),
  ]
  // A host without one of the features cannot land on its tab (e.g. preferences
  // carried over from another build); fall back rather than render nothing.
  const activeSettingsTab =
    settingsTab === 'media' && renderMediaSettings === undefined
      ? 'general'
      : settingsTab === 'tags' && !hasTagManager
        ? 'general'
        : settingsTab
  const [reviewScope, setReviewScope] = useState<ReviewScope>(() => loadReviewScope())
  // The #compose= deep link: parsed once at startup, held until the capture box
  // has actually mounted with it, then dropped — so a later remount of the
  // composer never resurrects text the user may already have sent or edited.
  const [composePreset, setComposePreset] = useState<string | null>(() => {
    if (typeof location === 'undefined') return null
    return readComposeDeepLink(location.hash) ?? readShareTarget(location.search)
  })
  const searchInput = useRef<HTMLInputElement>(null)
  const titleMenu = useRef<HTMLDivElement>(null)

  const [appearance] = useAppearance()

  useEffect(() => {
    if (injectStyles) injectFlomoStyles()
    // The web shell puts the appearance on the page before this bundle runs;
    // a host that mounts the panel into its own page has only this.
    applyAppearance(appearance)
  }, [injectStyles, appearance])

  // The address bar should not keep the note: strip the fragment as soon as the
  // app has read it, so a refresh or a shared bookmark starts clean.
  useEffect(() => {
    if (typeof location === 'undefined') return
    if (
      location.hash.startsWith('#compose=') ||
      location.hash.startsWith('#memo=') ||
      location.search !== ''
    ) {
      // The app keeps no URL state, so a consumed deep link leaves nothing behind.
      history.replaceState(null, '', location.pathname)
    }
  }, [])

  // Consumed once the capture box has mounted with the preset in hand.
  useEffect(() => {
    if (composePreset === null) return undefined
    if (!preview && snapshot.status === 'unlocked' && showsComposer(view)) {
      const timer = setTimeout(() => setComposePreset(null), 0)
      return () => clearTimeout(timer)
    }
    return undefined
  }, [composePreset, snapshot.status, view, preview])

  // The title dropdown closes on any click outside it and on Escape. Both listen
  // only while the menu is open; the click is heard on `pointerdown` so the menu
  // is gone before the click's `click` half can land somewhere new.
  useEffect(() => {
    if (!menuOpen) return undefined
    const closeOnPointer = (event: PointerEvent) => {
      if (titleMenu.current && !titleMenu.current.contains(event.target as Node)) {
        setMenuOpen(false)
      }
    }
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenuOpen(false)
    }
    document.addEventListener('pointerdown', closeOnPointer)
    document.addEventListener('keydown', closeOnEscape)
    return () => {
      document.removeEventListener('pointerdown', closeOnPointer)
      document.removeEventListener('keydown', closeOnEscape)
    }
  }, [menuOpen])

  // StrictMode immediately tears down its first mount. Skip that probe and always
  // probe a new session when connection settings change.
  useEffect(() => {
    let cancelled = false
    queueMicrotask(() => { if (!cancelled) void session.refresh() })
    return () => { cancelled = true }
  }, [session])

  const visible = useMemo(() => {
    if (view.kind === 'tag') return searchMemos(snapshot.memos, { tag: view.tag, expression })
    if (view.kind === 'day') return searchMemos(snapshot.memos, { day: view.day, expression })
    if (view.kind === 'all') return searchMemos(snapshot.memos, { expression })
    return []
  }, [snapshot.memos, view, expression])

  const reviewMemos = useMemo(
    () => (view.kind === 'review' ? dailyReview(snapshot.memos, reviewScope) : []),
    [snapshot.memos, view.kind, reviewScope],
  )

  const { activity, today } = useActivity(snapshot.memos, snapshot.tags.length)
  const { stats } = activity
  const todoCount = useMemo(() => activeTodoCount(snapshot.todos), [snapshot.todos])

  // One pass over cached tags: distinct diary days for the sidebar badge.
  const diaryCount = useMemo(() => countDiaryDays(snapshot.memos), [snapshot.memos])

  // The expiry banner only matters before the cliff; once the token has actually
  // been rejected, the auth-failed banner tells the whole story on its own.
  const tokenExpiry = useMemo(() => describeTokenExpiry(tokenExpiresAt), [tokenExpiresAt])

  // Narrowed to plain values before the hooks, so the memo dependencies are the
  // link target and the memo id rather than the whole view object.
  const linkTarget = view.kind === 'link' ? view.target : null
  const focusId = view.kind === 'focus' ? view.id : null

  const linkMatches = useMemo(
    () => (linkTarget === null ? [] : resolveLinkTarget(linkTarget, snapshot.memos)),
    [linkTarget, snapshot.memos],
  )

  /** Link results narrowed by the search box, mirroring the tag view. */
  const linkVisible = useMemo(
    () => (expression ? searchMemos(linkMatches, { expression }) : linkMatches),
    [linkMatches, expression],
  )

  const focused = useMemo(
    () => (focusId === null ? null : (snapshot.memos.find((memo) => memo.id === focusId) ?? null)),
    [focusId, snapshot.memos],
  )

  const focusedLinks = useMemo(
    () => (focused === null ? [] : outgoingLinks(focused, snapshot.memos)),
    [focused, snapshot.memos],
  )

  const focusedBacklinks = useMemo(
    () => (focused === null ? [] : backlinks(focused, snapshot.memos)),
    [focused, snapshot.memos],
  )
  // A note with chapters is read with the outline beside it, which takes its
  // width from beside the text: that view lays out the whole column. A note
  // without any stays in the reading column, where every other note is.
  const focusedContent = focused?.content ?? ''
  const focusedChapters = useMemo(() => needsOutline(outlineOf(focusedContent)), [focusedContent])

  const handleTagClick = useCallback((tag: string) => {
    setView({ kind: 'tag', tag })
    setQuery('')
  }, [])

  // The day's diary lives under one nested tag, so the tag view *is* the diary
  // page: clicking 日记 opens that tag, and the composer at the top — not an
  // inline editor on the card — is where the diary is written or changed. The
  // first save of the day creates the single memo; later visits reuse it (the
  // earliest one if old data left more than one), so the button can never mint
  // a second diary for a day. The saved diary is not repeated as a card under
  // the composer; it is in the editor and in 全部 like any other memo.
  const diaryTag = diaryTagOf(today)
  const isDiaryView = view.kind === 'tag' && diaryDayOf(view.tag) !== null
  useEffect(() => { if (!isDiaryView) setFromJournal(false) }, [isDiaryView])
  const diaryViewMemo = useMemo(() => {
    if (view.kind !== 'tag' || diaryDayOf(view.tag) === null) return null
    return diaryFor(snapshot.memos, view.tag) ?? null
  }, [view, snapshot.memos])

  const [pendingTemplate, setPendingTemplate] = useState<{ slot: string; text: string }>()
  const handleDiary = useCallback(() => {
    setFromJournal(false)
    const tag = diaryTagOf(dayOf(new Date()))
    const slot = `diary:${diaryDayOf(tag)}`
    if (!session.drafts?.get(slot) && !diaryFor(snapshot.memos, tag)) {
      const template = diaryTemplate(session.drafts, slot.slice(6))
      if (template.automatic) setPendingTemplate({ slot, text: withTemplate('', slot, template.text) })
    }
    setView({ kind: 'tag', tag })
    setQuery('')
    // Pull focus into the big composer so the day's diary is ready to type in.
    setComposeToken((token) => token + 1)
  }, [snapshot.memos, session, setView])

  /**
   * The diary composer's save. A diary day has exactly one memo: editing it
   * goes through session.edit. A day with no memo yet (a directly opened diary
   * URL) gets one, with the day tag appended if the writer removed it.
   */
  const handleDiarySave = useCallback(
    (content: string, mode: EditorModeName, base?: string) => {
      if (view.kind !== 'tag' || diaryDayOf(view.tag) === null) return
      const slot = `diary:${diaryDayOf(view.tag)}`
      // The timer can fire after navigation. Re-read the day at commit time.
      const current = diaryFor(session.getSnapshot().memos, view.tag)
      if (base !== undefined && (current?.content ?? '') !== base) return
      const next = diaryContent(content, view.tag)
      if (current && next !== current.content) {
        void session.drafts?.rememberVersion(current.id, current.content, base !== undefined)
        session.edit(current.id, next, mode)
      }
      const memo = current ?? session.add(next, undefined, mode)
      if (memo && session.drafts) {
        if (!current && !session.drafts.get(slot)) {
          // A scheduled template can be the first edit, before a field is mounted.
          void session.drafts.put(slot, { value: next, base: '', editorMode: mode, submitted: { id: memo.id, content: next } })
        } else session.drafts.submitted(slot, memo.id, next)
      }
      if (base !== undefined && session.queueEditorSave) session.queueEditorSave()
      else if (session.drafts) void session.save()
    },
    [session, view],
  )

  const handleAdd = useCallback(
    (content: string, mode: EditorModeName) => {
      const memo = session.add(content, undefined, mode)
      if (memo && session.drafts) session.drafts.submitted(session.drafts.captureSlot, memo.id, content)
      if (session.queueEditorSave) void session.save()
      // Writing is the common case, so pull the user back to the live feed if
      // they were browsing a tag or a review panel.
      setQuery('')
      setView({ kind: 'all' })
    },
    [session, routing],
  )

  const handleAddImage = useCallback(
    (bytes: Uint8Array, mime: string) => session.addImage(bytes, mime),
    [session],
  )

  const handleReadImage = useCallback(
    (ref: string) => session.readImage(ref),
    [session],
  )

  const handleImport = useCallback(
    async (event: React.ChangeEvent<HTMLInputElement>) => {
      const input = event.currentTarget
      const file = input.files?.[0]
      if (!file) return
      try {
        setImportMessage(await session.importJson(await file.text()))
      } catch (error) {
        setImportMessage(
          `导入失败：${error instanceof Error ? error.message : String(error)}`,
        )
      } finally {
        // Cleared so picking the same file twice still fires a change event.
        input.value = ''
      }
    },
    [session],
  )

  const handleLinkClick = useCallback((target: string) => {
    setView({ kind: 'link', target })
    setQuery('')
  }, [])

  const openDiary = useCallback((day: string, address?: Destination) => {
    if (!diaryDayOf(diaryTagOf(day))) return
    setLocator(address)
    setFromJournal(viewRef.current.kind === 'journal')
    setView({ kind: 'tag', tag: diaryTagOf(day) })
    setQuery('')
  }, [routing])

  const handleOpen = useCallback((id: string) => {
    const address = readNodeRef(id)
    if (address) return openDiary(address.day, address)
    setView({ kind: 'focus', id })
    setQuery('')
  }, [openDiary])

  const notes = useNoteTabs(workspaceDrafts, snapshot.memos, focusId, handleOpen, () => {
    setView({ kind: 'all' })
    setQuery('')
  })

  // 批注: pull the user back to the capture box with the referenced memo's
  // link already in it — flomo's flow, exactly.
  const handleAnnotate = useCallback(
    (memo: Memo) => {
      setView({ kind: 'all' })
      setQuery('')
      setComposePreset(`@[${memo.id}] `)
      setComposeToken((token) => token + 1)
    },
    [],
  )

  /**
   * The mutation and navigation callbacks every feed shares.
   *
   * Built once and spread into each `<Feed>`, so adding a callback does not mean
   * remembering to thread it through five call sites.
   */
  const memoHandlers = useMemo(
    () => ({
      readOnly: preview,
      resumeMemoId,
      recyclable: !!session.restoreMemo,
      drafts: session.drafts,
      recentMemos: snapshot.memos,
      knownTags: snapshot.tags,
      onEdit: (id: string, content: string, mode?: EditorModeName, base?: string, automatic = base !== undefined) => {
        const old = session.getSnapshot().memos.find(m => m.id === id)
        if (!old || (base !== undefined && old.content !== base)) return false
        if (old.content !== content) void session.drafts?.rememberVersion(id, old.content, automatic)
        session.edit(id, content, mode)
        return true
      },
      onRemove: (id: string) => {
        const memo = session.getSnapshot().memos.find(m => m.id === id)
        const slots = [`memo:${id}`]
        if (memo) {
          for (const tag of memo.tags) {
            const day = diaryDayOf(tag)
            if (day && diaryFor(session.getSnapshot().memos, tag)?.id === id) {
              slots.push('diary:' + day)
            }
          }
        }
        if (slots.some(slot => {
          const draft = session.drafts?.get(slot)
          return draft && !draft.submitted && draft.value !== memo?.content
        })) {
          window.alert('这篇笔记还有未提交的草稿。请先打开编辑器保存或放弃草稿，再删除笔记。')
          return
        }
        for (const slot of slots) session.drafts?.discard(slot)
        session.remove(id)
      },
      onPin: (id: string) => session.pin(id),
      onTagClick: handleTagClick,
      onLinkClick: handleLinkClick,
      onOpen: handleOpen,
      onAnnotate: handleAnnotate,
      readImage: handleReadImage,
      onAddImage: handleAddImage,
    }),
    [session, preview, resumeMemoId, snapshot.memos, snapshot.tags, handleTagClick, handleLinkClick, handleOpen, handleAnnotate, handleReadImage, handleAddImage],
  )

  const [locking, setLocking] = useState(false)
  const [lockError, setLockError] = useState<string | null>(null)
  const lock = useCallback(async () => {
    if (locking || !session.lock || session.getSnapshot().status !== 'unlocked') return
    setMenuOpen(false)
    setTrash(false)
    setLocking(true)
    setLockError(null)
    try {
      await session.lock()
    } catch (error) {
      setLockError(error instanceof Error ? error.message : '未能锁定笔记，请重试。')
    } finally {
      setLocking(false)
    }
  }, [session, locking])

  const handleShortcut = useCallback(
    (action: ShortcutAction) => {
      switch (action.kind) {
        case 'switch':
          notes.quick()
          return
        case 'lock':
          void lock()
          return
        case 'search':
          searchInput.current?.focus()
          searchInput.current?.select()
          return
        case 'compose':
          // The composer only exists where writing makes sense, so on a panel
          // that has none, go to the feed first — the key should never be a
          // silent no-op.
          if (!showsComposer(view)) setView({ kind: 'all' })
          setComposeToken((token) => token + 1)
          return
        case 'view':
          setView({ kind: action.view })
          setQuery('')
          return
      }
    },
    [view, lock, notes.quick],
  )

  useShortcuts(handleShortcut, snapshot.status === 'unlocked', !!session.lock, !!workspaceDrafts)

  // The panels below return early while the vault is locked, and hooks have to
  // run in the same order on every pass — so everything hooked is called up
  // here, even where only the unlocked tree reads it. (Three useMemos placed
  // after those returns blanked the whole app the moment the vault unlocked.)
  const lastSync = snapshot.lastSyncAt ? new Date(snapshot.lastSyncAt).toLocaleString('zh-CN', { hour12: false }) : ''
  const syncStatus = syncLabel(snapshot)
  const listStatus = syncStatus || (!snapshot.lastSavedAt && lastSync ? '已同步' : savedLabel(snapshot.lastSavedAt))
  // Memoised, not built inline: a fresh object here re-rendered the feed on
  // every pass of the shell, which is every keystroke in the search box.
  const paging = useMemo(() => ({ page, size: pageSize, change: changePage }), [page, pageSize, changePage])
  const feedPaging = useMemo(
    () => ({ ...paging, status: preview ? '本机只读' : listStatus }),
    [paging, preview, listStatus],
  )
  // A context value is compared by identity: a new function here re-rendered
  // every outline editor under the provider on every pass of the shell.
  const extractBranch = useMemo(
    () => (preview ? null : (text: string) => { session.add(text, undefined, 'outline'); void session.save() }),
    [preview, session],
  )

  const noteActions = useMemo<NoteActions | undefined>(() => preview ? undefined : ({
    create(content, mode = 'markdown') {
      const memo = session.add(content, undefined, mode)
      // Keep the source draft recoverable as a separate capture until the
      // new copy uploads. Do not take over a partially written quick note.
      if (memo && session.drafts) void session.drafts.put('capture:' + memo.id, {
        value: content, base: '', editorMode: mode, submitted: { id: memo.id, content },
      })
      void session.save()
    },
    append: session.drafts ? (id, content) => {
      const all = session.getSnapshot().memos
      const target = all.find(m => m.id === id)
      if (!target || memoEditorMode(target, all, session.drafts) !== 'markdown' ||
        session.drafts?.get('memo:' + id) || target.tags.some(tag => {
          const day = diaryDayOf(tag)
          return day && session.drafts?.get('diary:' + day)
        })) return false
      void session.drafts?.rememberVersion(id, target.content)
      const next = target.content + '\n\n' + content
      session.edit(id, next, 'markdown')
      void session.drafts?.put('memo:' + id, {
        value: next, base: target.content, editorMode: 'markdown', submitted: { id, content: next },
      })
      void session.save()
      return true
    } : undefined,
    save(automatic) {
      if (automatic && session.queueEditorSave) session.queueEditorSave()
      else void session.save()
    },
  }), [preview, session])

  if (snapshot.status === 'probing') {
    return (
      <div className="fl-root">
        <div className="fl-main">
          <div className="fl-loading">
            <span className="fl-spinner" />
            <span role="status">{snapshot.progress || '正在连接保险库…'}</span>
          </div>
        </div>
      </div>
    )
  }

  if (snapshot.status === 'unconfigured') {
    if (renderUnconfigured) {
      return (
        <div className="fl-root">
          <div className="fl-main">
            <div className="fl-column">{renderUnconfigured()}</div>
          </div>
        </div>
      )
    }
    return (
      <div className="fl-root">
        <div className="fl-main">
          <div className="fl-empty">尚未配置数据仓库。</div>
        </div>
      </div>
    )
  }

  if (snapshot.status !== 'unlocked') {
    // The reset path is offered only when the backend can actually rewrite its
    // vault; a host whose protocol cannot would otherwise promise a button that
    // fails after the user has committed to it.
    const reinitialize = session.reinitialize?.bind(session)
    return (
      <UnlockGate
        hasVault={snapshot.status !== 'empty'}
        status={snapshot.status}
        progress={snapshot.progress}
        error={snapshot.error}
        recoveryCode={snapshot.recoveryCode}
        brand={brand}
        canRemember={!!session.lock}
        onCreate={(password, options) => void session.create(password, options)}
        onUnlock={(password, options) => void session.unlock(password, options)}
        onUnlockWithRecovery={(code, options) => void session.unlockWithRecovery(code, options)}
        onDismissRecovery={() => session.dismissRecovery()}
        {...(reinitialize === undefined
          ? {}
          : { onReinitialize: async (password: string, options: UnlockOptions) => {
            if (await session.hasLocalEdits?.() &&
                !window.confirm('本机有草稿或待同步的内容。重新初始化会永久清除它们，仍要继续吗？')) return
            await reinitialize(password, options)
          } })}
        {...(onResetConnection === undefined ? {} : { onResetConnection })}
      />
    )
  }

  const searching = query.trim().length > 0
  // Views that lay out their own width — a calendar, a chart grid, settings —
  // keep the whole column. So does a single note being read with its outline,
  // which brings its own measure. Everything else is the reading column.
  const wideView = view.kind === 'todo' || view.kind === 'journal' || view.kind === 'learning' ||
    view.kind === 'insight' || view.kind === 'heatmap' || view.kind === 'settings' || view.kind === 'updates' ||
    (view.kind === 'focus' && !!(focusedChapters || notes.side))
  const previewMemos = preview && view.kind === 'learning' ? snapshot.memos.filter(lessonDay)
    : isDiaryView ? visible : null
  const diarySlot = view.kind === 'tag' ? `diary:${diaryDayOf(view.tag)}` : ''
  const diaryStatus = syncStatus || (session.drafts?.get(diarySlot)?.submitted ? '待同步'
    : diaryViewMemo ? '已同步' : '新日记')

  return (
    <div ref={root} className="fl-root" style={{
      '--flomo-memo-max-lines': memoEditLayout.maxLines,
      '--flomo-memo-extra-lines': memoEditLayout.extraLines,
    } as React.CSSProperties}>
      <EditorViewport />
      {!preview && trash && <RecycleBin items={snapshot.trashed ?? []} session={session} close={() => setTrash(false)} />}
      <WikiPreview memos={snapshot.memos} />
      <Sidebar
        view={view}
        memos={snapshot.memos}
        tags={snapshot.tags}
        activity={activity}
        todoCount={todoCount}
        draftCount={savedDrafts?.length}
        onRecent={workspaceDrafts ? notes.quick : undefined}
        releaseVersion={releases?.[0] && releaseVersion(releases[0].day)}
        onSelect={selectView}
        onDiary={handleDiary}
        diaryTag={diaryTag}
        diaryCount={diaryCount}
        onTrash={!preview && session.restoreMemo ? openTrash : undefined}
        brand={brand}
        showSettings={showSettings}
      />

      {/* Same width on every view (set by .fl-main), so switching between the
          memo feed and TODO never shifts the sidebar or reflows the page. */}
      <AiContext.Provider value={ai}>
      <ExtractBranch.Provider value={extractBranch}>
      <NoteActionsContext.Provider value={noteActions}>
      <SyncContext.Provider value={syncStatus}>
      <main className="fl-main" data-wide={wideView || undefined} onClickCapture={notes.wiki}>
        <div className="fl-column">
          <div className="fl-column-head">
            <div className="fl-title-wrap" ref={titleMenu}>
              <h1 className="fl-column-title">
                <button
                  type="button"
                  className="fl-title-toggle"
                  aria-haspopup="menu"
                  aria-expanded={menuOpen}
                  onClick={() => setMenuOpen((open) => !open)}
                >
                  {viewTitle(view)}
                  <span className="fl-title-caret" aria-hidden="true">
                    ▾
                  </span>
                </button>
              </h1>
              {session.checkSync && <SyncStatus session={session} state={snapshot} />}
              {menuOpen ? (
                <div className="fl-title-menu" role="menu" aria-label="切换视图">
                  {VIEW_MENU.filter(item =>
                    (item.kind !== 'drafts' || session.drafts) &&
                    (item.kind !== 'updates' || releases?.length)
                  ).map((item) => (
                    <button
                      key={item.kind}
                      type="button"
                      role="menuitem"
                      className="fl-title-menu-item"
                      data-current={sameView(view, { kind: item.kind }) ? 'true' : 'false'}
                      onClick={() => {
                        setView({ kind: item.kind })
                        setQuery('')
                        setMenuOpen(false)
                      }}
                    >
                      {item.label}
                    </button>
                  ))}
                  {!preview && session.restoreMemo && <button type="button" role="menuitem" className="fl-title-menu-item"
                    onClick={() => { setMenuOpen(false); setTrash(true) }}>回收站</button>}
                  {session.lock && <button type="button" role="menuitem" className="fl-title-menu-item"
                    title="Ctrl / ⌘ + Shift + L · 锁定当前页面并取消免密"
                    aria-keyshortcuts="Control+Shift+L Meta+Shift+L" disabled={locking}
                    onClick={() => void lock()}>{locking ? '锁定中…' : '锁定笔记'}</button>}
                </div>
              ) : null}
            </div>
            {!isDiaryView &&
            (view.kind === 'all' ||
              view.kind === 'tag' ||
              view.kind === 'day' ||
              view.kind === 'link' ||
              view.kind === 'updates') ? (
              <div className="fl-search" style={{ position: 'relative', width: searching ? 'min(52%, 450px)' : undefined }}>
                <input
                  ref={searchInput}
                  type="search"
                  value={query}
                  placeholder={view.kind === 'updates' ? '搜索版本或更新内容' : '搜索…'}
                  aria-label={view.kind === 'updates' ? '搜索版本更新' : '搜索 MEMO'}
                  onChange={(event) => changeSearch(event.target.value)}
                />
                {!searching && <span className="fl-search-kbd" aria-hidden="true">
                  <kbd>Ctrl</kbd>
                  <kbd>K</kbd>
                </span>}
                {view.kind !== 'updates' && <SearchHelp input={searchInput} change={changeSearch} />}
              </div>
            ) : null}
          </div>

          {workspaceDrafts && notes.tabs.length > 0 && <TabShelf notes={notes} active={focusId}
            drafts={workspaceDrafts} pending={snapshot.pendingMemoIds} />}
          {workspaceDrafts && notes.picker && <QuickSwitcher notes={notes} active={focusId} />}
          {lockError && <div role="alert" className="fl-notice fl-notice-error">
            <span>{lockError}</span>
            <button className="fl-button" type="button" onClick={() => setLockError(null)}>知道了</button>
          </div>}
          {preview ? <>
            <div className="fl-notice" role="status" style={{ flexWrap: 'wrap' }}>
              <span>
                {snapshot.syncing ? snapshot.progress : snapshot.authFailed ? '令牌已失效' :
                  `${snapshot.offline ? '离线中' : '同步失败'} · ${snapshot.syncIssue || '无法核对云端版本'}`}
                <br />本机只读 · 同步完成后可编辑{lastSync && ' · 上次同步 ' + lastSync}
              </span>
              {!snapshot.syncing && <span className="fl-notice-actions">
                {snapshot.authFailed && onEditConnection &&
                  <button className="fl-button" type="button" onClick={onEditConnection}>修改连接</button>}
                <button className="fl-button" type="button" onClick={() => void session.retrySync?.()}>重新同步</button>
              </span>}
            </div>
            {view.kind === 'todo' ? <div className="fl-card-lg">
              {flattenTodos(snapshot.todos).map(({ todo, depth }) =>
                <p key={todo.id} style={{ paddingLeft: depth * 16, overflowWrap: 'anywhere' }}>
                  {todo.completedAt ? '☑' : '☐'} {todo.content} {todo.due}
                </p>)}
              {!snapshot.todos.length && '暂无待办'}
            </div> : previewMemos ? <Feed memos={previewMemos} paging={paging}
              emptyText="本机暂无记录。" {...memoHandlers} /> :
              ['drafts', 'journal', 'insight', 'settings', 'random'].includes(view.kind) &&
                <div className="fl-empty">同步完成后可使用此功能。现在可以在「全部笔记」中搜索。</div>}
          </> : <>
          {session.drafts && <TabNotice drafts={session.drafts} />}
          {snapshot.localIssue && <div className="fl-notice fl-notice-error" role="alert">{snapshot.localIssue}</div>}
          {(session.resolveConflict || !!snapshot.conflictCopies) && <ConflictNotice session={session} state={snapshot} />}
          {!snapshot.authFailed && !snapshot.error && (snapshot.offline || snapshot.syncIssue) &&
            <div className="fl-notice" role="status" style={{ flexWrap: 'wrap' }}>
              <span>{snapshot.offline ? session.retrySync ? '离线中，联网后自动同步。' : '离线中，改动要等联网后才会写进仓库。' : snapshot.syncIssue}
                {snapshot.pendingSync && !snapshot.localIssue && ' 本机有待同步的改动。'}
                {lastSync && ' 上次同步 ' + lastSync}</span>
              {session.retrySync && <button type="button" className="fl-button" disabled={snapshot.syncing}
                onClick={() => void session.retrySync?.()}>{snapshot.syncing ? '同步中…' : '重新同步'}</button>}
            </div>}

          {snapshot.authFailed ? (
            <div className="fl-notice fl-notice-error">
              <span>
                GitHub 令牌已过期或被撤销。请修改连接并重新同步。
              </span>
              <span className="fl-notice-actions">
                <a
                  className="fl-button"
                  href={GITHUB_TOKEN_URL}
                  target="_blank"
                  rel="noreferrer"
                >
                  去 GitHub 创建新令牌
                </a>
                {onEditConnection ? (
                  <button type="button" className="fl-button" onClick={onEditConnection}>
                    修改连接
                  </button>
                ) : null}
                <button
                  type="button"
                  className="fl-button fl-button-ghost"
                  onClick={() => void (snapshot.syncIssue ? session.retrySync?.() : session.save())}
                >
                  重试保存
                </button>
              </span>
            </div>
          ) : snapshot.error ? (
            <div className="fl-notice fl-notice-error">
              <span>{snapshot.error}</span>
              <button type="button" className="fl-button fl-button-ghost" onClick={() => void (snapshot.syncIssue ? session.retrySync?.() : session.save())}>
                重试保存
              </button>
            </div>
          ) : null}

          {tokenExpiry && !snapshot.authFailed ? (
            <div
              className={
                tokenExpiry.level === 'expired' ? 'fl-notice fl-notice-error' : 'fl-notice'
              }
            >
              <span>{tokenExpiry.label}建议提前创建新令牌，再在「修改连接」里更新。</span>
              <span className="fl-notice-actions">
                <a
                  className="fl-button"
                  href={GITHUB_TOKEN_URL}
                  target="_blank"
                  rel="noreferrer"
                >
                  去 GitHub 创建新令牌
                </a>
                {onEditConnection ? (
                  <button type="button" className="fl-button" onClick={onEditConnection}>
                    修改连接
                  </button>
                ) : null}
              </span>
            </div>
          ) : null}

          {pendingTemplate && pendingTemplate.slot === diarySlot && !diaryViewMemo && !session.drafts?.get(diarySlot) ? (
            <section className="fl-composer fl-editor-mode" aria-label="新建日记">
              <span>选择类型后自动套用日记模板</span>
              <ModeChoices outline={!!session.drafts?.outlineMode(diarySlot)} choose={(mode) => {
                handleDiarySave(pendingTemplate.text, mode, '')
                setPendingTemplate(undefined)
              }} />
              <button type="button" onClick={() => setPendingTemplate(undefined)}>这次不用模板</button>
            </section>
          ) : view.kind === 'tag' && isDiaryView ? (
            <Composer
              // The first autosave creates an id. Keep the editor and caret in place.
              key={view.tag}
              navigation={{ open: openDiary, target: locator?.day === diarySlot.slice(6) ? locator : undefined,
                tasks: session.linkTodos ? {
                  items: snapshot.todos, trash: snapshot.todoTrash ?? [], memo: diaryViewMemo,
                  connect: (ids) => {
                    const current = diaryFor(session.getSnapshot().memos, view.tag)
                    return current ? session.linkTodos?.(current.id, diarySlot.slice(6), ids) ?? 0 : 0
                  },
                } : undefined,
                fromJournal, review: (tab) => {
                  if (!fromJournal || tab) setJournal(journalState(diarySlot.slice(6), tab))
                  setView({ kind: 'journal' })
                  setQuery('')
                },
                consumed: () => setLocator(undefined) }}
              onOpen={handleOpen}
              onLinkClick={handleLinkClick}
              draftSlot={diarySlot}
              historyId={diaryViewMemo?.id}
              savedMode={diaryViewMemo ? memoEditorMode(diaryViewMemo, snapshot.memos, session.drafts) : undefined}
              drafts={session.drafts}
              autosave={session.drafts ? handleDiarySave : undefined}
              saveStatus={session.drafts ? diaryStatus : undefined}
              onSubmit={handleDiarySave}
              onAddImage={handleAddImage}
              readImage={handleReadImage}
              knownTags={snapshot.tags}
              initialValue={diaryViewMemo?.content ?? ''}
              recentMemos={snapshot.memos}
              focusToken={composeToken}
              tall
              keepValueOnSubmit
              placeholder="写这一天的日记…"
            />
          ) : showsComposer(view) ? (
            <Composer
              key={session.drafts?.captureSlot}
              onOpen={handleOpen}
              onLinkClick={handleLinkClick}
              draftSlot={session.drafts?.captureSlot}
              onSubmit={handleAdd}
              onOpenDrafts={() => { setView({ kind: 'drafts' }); setQuery('') }}
              drafts={session.drafts}
              onAddImage={handleAddImage}
              readImage={handleReadImage}
              knownTags={snapshot.tags}
              preset={composePreset ?? undefined}
              recentMemos={snapshot.memos}
              focusToken={composeToken}
            />
          ) : null}

          {/* The calendar and the headline numbers live in the sidebar, the way flomo
              arranges them — they describe the whole corpus, so above the feed they
              only pushed the notes down the page. What is left here is the one
              number that belongs to this list rather than to the corpus. */}
          {!searching && (view.kind === 'all' || view.kind === 'day') && visible.length <= MIN_PAGE_SIZE ? (
            <div className="fl-stats-strip fl-list-stats">
              <span>
                共 <strong>{visible.length}</strong> 条
              </span>
              <span>{listStatus}</span>
            </div>
          ) : null}

          {view.kind === 'drafts' && session.drafts && <DraftView
            drafts={session.drafts} items={savedDrafts ?? []} session={session}
            onOpen={handleOpen} readImage={handleReadImage}
            onCompose={() => { setQuery(''); setView({ kind: 'all' }); setComposeToken(token => token + 1) }}
          />}

          {view.kind === 'todo' ? (
            /* Bound conditionally on purpose: a backend without todo support
               must arrive here as `undefined`, which is exactly the signal
               TodoView uses to show its "use the web app" notice. */
            <DeferredTodoView
              todos={snapshot.todos}
              trash={snapshot.todoTrash}
              canUndo={snapshot.canUndoTodos}
              onBatch={session.batchTodos?.bind(session)}
              onSource={(ref) => openDiary(ref.day, ref)}
              memos={snapshot.memos}
              hasDraft={ref => ['diary:' + ref.day, 'memo:' + ref.memoId].some(slot => {
                const entry = session.drafts?.get(slot)
                return !!entry && !entry.submitted
              })}
              onAdd={session.addTodo?.bind(session)}
              onAddFields={session.addTodoFields?.bind(session)}
              aiConfig={ai.config}
              onOpenSettings={() => { setSettingsTab('general'); setView({ kind: 'settings' }) }}
              onEdit={session.editTodo?.bind(session)}
              onUpdate={session.updateTodo?.bind(session)}
              onToggle={session.toggleTodo?.bind(session)}
              onRemove={session.removeTodo?.bind(session)}
              onIndent={session.indentTodo?.bind(session)}
              onOutdent={session.outdentTodo?.bind(session)}
              onMove={session.moveTodo?.bind(session)}
              onMoveUnder={session.moveTodoUnder?.bind(session)}
              onMoveBeside={session.moveTodoBeside?.bind(session)}
              onClearCompleted={session.clearCompletedTodos?.bind(session)}
            />
          ) : null}

          </>}

          {!isDiaryView &&
          (view.kind === 'all' || view.kind === 'tag' || view.kind === 'day') ? (
            <Feed
              memos={visible}
              search={expression}
              searchInput={searchInput}
              paging={feedPaging}

              emptyText={
                searching || view.kind === 'tag'
                  ? '没有匹配的记录。'
                  : view.kind === 'day'
                    ? '这一天还没有记录。'
                    : '还没有记录，写下第一条吧。'
              }
              {...memoHandlers}
            />
          ) : null}

          {view.kind === 'link' ? (
            <Feed
              key={view.target}
              heading={wikiDestination(view.target).heading}
              memos={linkVisible}
              search={expression}
              searchInput={searchInput}
              paging={paging}
              emptyText={'没有找到与「' + view.target + '」匹配的笔记。'}
              {...memoHandlers}
            />
          ) : null}

          {view.kind === 'focus' ? (
            focused === null ? (
              <div className="fl-empty">这条记录已经不在了。
                <button type="button" className="fl-button" onClick={() => setView({ kind: 'all' })}>返回全部笔记</button>
              </div>
            ) : (
              <div className="fl-note-layout" data-split={!!notes.side}
                style={{ '--main-share': notes.width + '%' } as React.CSSProperties}>
              <ReadingView
                content={focused.content}
                after={
                  <>
                    <NoteLinks key={focused.id} note={focused} memos={snapshot.memos} session={session}
                      readOnly={preview} onOpen={handleOpen} onLink={handleLinkClick}
                      onEdit={(memo, content) => memoHandlers.onEdit(memo.id, content, memo.editorMode, memo.content, false)} />
                    {focusedLinks.length > 0 ? (
                      <>
                        <div className="fl-sidebar-section" style={{ margin: '24px 0 6px' }}>
                          出链
                        </div>
                        <div className="fl-link-list">
                          {focusedLinks.map((link) => (
                            <button
                              key={link.target}
                              type="button"
                              className="fl-link-row"
                              onClick={() => handleLinkClick(link.target)}
                              title={
                                link.matches.length === 0
                                  ? '还没有记录提到它'
                                  : `${link.matches.length} 条记录`
                              }
                            >
                              <span className="fl-tag-name">[[{link.target}]]</span>
                              <span className="fl-nav-count">{link.matches.length}</span>
                            </button>
                          ))}
                        </div>
                      </>
                    ) : null}

                    <div className="fl-sidebar-section" style={{ margin: '24px 0 6px' }}>
                      反向链接 {focusedBacklinks.length}
                    </div>
                    {focusedBacklinks.length === 0 ? (
                      <p className="fl-review-note">
                        还没有其他记录链接到这里。在别处写 <code>[[正文里的一个词]]</code> 就会连过来。
                      </p>
                    ) : (
                      <Feed
                        memos={focusedBacklinks.map((link) => link.source)}
                        inSplit={notes.side?.id}
                        paging={paging}
                        {...memoHandlers}
                      />
                    )}
                  </>
                }
              >
                <div className="fl-card-lg">
                  <Feed key={focused.id} memos={[focused]} reading {...memoHandlers}
                    reopenTab={notes.editing} onTabEdit={notes.changeEditor} />
                </div>
              </ReadingView>
              {notes.side && <SplitHandle notes={notes} />}
              {notes.side && <ReferencePanel key={notes.side.id} notes={notes} memo={notes.side} {...memoHandlers} />}
              </div>
            )
          ) : null}

          {view.kind === 'review' ? (
            <>
              <p className="fl-review-note">
                每天固定抽出一批旧笔记。每天来看一次，等于和过去的自己碰个面。范围设置只影响明天的抽取。
              </p>
              <div className="fl-review-settings">
                <div className="fl-review-setting">
                  <span className="fl-review-label">内容范围</span>
                  <div className="fl-review-options">
                    {([['all', '全部内容'], ['include', '包含标签'], ['exclude', '排除标签'], ['untagged', '无标签']] as const).map(([mode, label]) => (
                      <button
                        key={mode}
                        type="button"
                        className="fl-review-option"
                        data-active={reviewScope.tagMode === mode}
                        onClick={() => {
                          const next = { ...reviewScope, tagMode: mode }
                          setReviewScope(next)
                          saveReviewScope(next)
                        }}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  {reviewScope.tagMode === 'include' || reviewScope.tagMode === 'exclude' ? (
                    <select
                      className="fl-review-tag"
                      value={reviewScope.tag}
                      onChange={(event) => {
                        const next = { ...reviewScope, tag: event.target.value }
                        setReviewScope(next)
                        saveReviewScope(next)
                      }}
                    >
                      <option value="">选择标签…</option>
                      {snapshot.tags.map((tag) => (
                        <option key={tag.tag} value={tag.tag}>
                          #{tag.tag}
                        </option>
                      ))}
                    </select>
                  ) : null}
                </div>
                <div className="fl-review-setting">
                  <span className="fl-review-label">时间范围</span>
                  <div className="fl-review-options">
                    {([['全部时间', null], ['1 年内', 12], ['6 个月内', 6], ['3 个月内', 3], ['1 个月内', 1]] as const).map(([label, months]) => (
                      <button
                        key={label}
                        type="button"
                        className="fl-review-option"
                        data-active={reviewScope.months === months}
                        onClick={() => {
                          const next = { ...reviewScope, months }
                          setReviewScope(next)
                          saveReviewScope(next)
                        }}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="fl-review-setting">
                  <span className="fl-review-label">回顾数量</span>
                  <div className="fl-review-options">
                    {[4, 8, 12, 16, 20, 24].map((count) => (
                      <button
                        key={count}
                        type="button"
                        className="fl-review-option"
                        data-active={reviewScope.count === count}
                        onClick={() => {
                          const next = { ...reviewScope, count }
                          setReviewScope(next)
                          saveReviewScope(next)
                        }}
                      >
                        {count} 条/天
                      </button>
                    ))}
                  </div>
                </div>
              </div>
              <Feed
                memos={reviewMemos}
                emptyText="还没有足够的旧记录可供回顾。"
                {...memoHandlers}
              />
            </>
          ) : null}

          {view.kind === 'updates' && <ReleaseNotes releases={releases ?? []} query={query} />}

          {view.kind === 'heatmap' ? (
            <HeatmapView
              memos={snapshot.memos}
              counts={activity.counts}
              onSelectDay={(day) => {
                setView({ kind: 'day', day })
                setQuery('')
              }}
            />
          ) : null}

          {!preview && <>
          {((!snapshot.syncing && !snapshot.syncIssue && session.receiveLearning) || view.kind === 'learning' || session.drafts?.preference('daily-learning-inbox', '')) && (
            <DeferredLearning active={view.kind === 'learning'} session={session} memos={snapshot.memos} open={handleOpen} />
          )}

          {view.kind === 'insight' ? (
            <InsightView
              memos={snapshot.memos}
              tags={snapshot.tags.map((tag) => tag.tag)}
              onOpenSettings={() => { setSettingsTab('general'); setView({ kind: 'settings' }) }}
              onSaveNote={(content) => session.add(content, undefined, 'markdown')}
            />
          ) : null}

          {view.kind === 'journal' && <JournalView memos={snapshot.memos} session={session}
            state={journal} change={setJournal} open={openDiary} />}
          {view.kind === 'random' && <RandomView memos={snapshot.memos} tags={snapshot.tags} handlers={memoHandlers} />}

          {view.kind === 'settings' ? (
            <>
              <div className="fl-settings-tabs" role="tablist" aria-label="设置分类">
                {settingsTabs.map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    id={`settings-tab-${tab.id}`}
                    aria-selected={activeSettingsTab === tab.id}
                    aria-controls={`settings-panel-${tab.id}`}
                    data-active={activeSettingsTab === tab.id ? 'true' : 'false'}
                    onClick={() => setSettingsTab(tab.id)}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
              {activeSettingsTab === 'general' ? (
                <div
                  role="tabpanel"
                  id="settings-panel-general"
                  aria-labelledby="settings-tab-general"
                >
              <div className="fl-card-lg">
                <div className="fl-stats-strip" style={{ marginTop: 0 }}>
                  <span>
                    笔记 <strong>{stats.memos}</strong> 条
                  </span>
                  <span>
                    标签 <strong>{stats.tags}</strong> 个
                  </span>
                  <span>
                    活跃 <strong>{stats.activeDays}</strong> 天
                  </span>
                  <span>
                    连续 <strong>{stats.streak}</strong> 天
                  </span>
                </div>
                {snapshot.startup && <details className="fl-review-note" style={{ marginTop: 14 }}>
                  <summary style={{ cursor: 'pointer' }}>上次同步 {lastSync} · 启动详情</summary>
                  <p>解锁到可阅读 {snapshot.startup.readyMs} 毫秒 · 同步完成 {snapshot.startup.syncMs} 毫秒</p>
                  <p>共 {snapshot.startup.months} 个月，本机复用 {snapshot.startup.hits} 个月，
                    下载 {snapshot.startup.months - snapshot.startup.hits} 个月</p>
                </details>}
                <p className="fl-review-note" style={{ marginTop: 14 }}>
                  笔记以 AES-256-GCM 加密后存放，密码不会离开本机。请务必另存好恢复码 ——
                  忘记密码时它是唯一的入口。
                </p>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="fl-button fl-button-primary"
                    onClick={() => void (snapshot.syncIssue ? session.retrySync?.() : session.save())}
                    disabled={snapshot.saving}
                  >
                    {snapshot.saving ? '保存中…' : '立即保存'}
                  </button>
                  <button
                    type="button"
                    className="fl-button"
                    disabled={snapshot.memos.length === 0}
                    onClick={() =>
                      downloadText(
                        exportFilename('md'),
                        memosToMarkdown(snapshot.memos),
                        'text/markdown',
                      )
                    }
                  >
                    导出 Markdown
                  </button>
                  <button
                    type="button"
                    className="fl-button"
                    disabled={snapshot.memos.length === 0}
                    onClick={() =>
                      downloadText(
                        exportFilename('json'),
                        memosToJson(snapshot.memos),
                        'application/json',
                      )
                    }
                  >
                    导出 JSON
                  </button>
                  <label className="fl-button" style={{ cursor: 'pointer' }}>
                    导入 JSON
                    <input
                      type="file"
                      accept="application/json,.json"
                      className="fl-visually-hidden"
                      onChange={(event) => void handleImport(event)}
                    />
                  </label>
                </div>
                <p className="fl-recovery-hint">
                  导出的是明文。请把它放在你信任的地方 —— 这也是万一忘记密码和恢复码时，
                  唯一能把文字带走的办法。
                </p>
                <p className="fl-recovery-hint">
                  导入是<strong>只增不改</strong>的：id 相同的记录会被跳过，
                  不会覆盖你现在的版本。
                </p>
                {importMessage ? (
                  <pre className="fl-import-report">{importMessage}</pre>
                ) : null}
              </div>
              {session.lock && <DeviceTrustSettings lock={lock} locking={locking} />}
              <MemoEditSettings layout={memoEditLayout} onChange={setMemoEditLayout} />
              {session.drafts && <MarkdownKeySettings drafts={session.drafts} />}
              <VaultBackup session={session} />
              {renderSettingsExtra?.()}
              <AiSettings />
                </div>
              ) : null}
              {activeSettingsTab === 'appearance' ? (
                <div
                  role="tabpanel"
                  id="settings-panel-appearance"
                  aria-labelledby="settings-tab-appearance"
                >
                  <AppearanceSettings />
                </div>
              ) : null}
              {activeSettingsTab === 'media' && renderMediaSettings !== undefined ? (
                <div
                  role="tabpanel"
                  id="settings-panel-media"
                  aria-labelledby="settings-tab-media"
                >
                  {renderMediaSettings()}
                </div>
              ) : null}
              {activeSettingsTab === 'tags' &&
              session.addTag !== undefined &&
              session.removeTag !== undefined ? (
                <div
                  role="tabpanel"
                  id="settings-panel-tags"
                  aria-labelledby="settings-tab-tags"
                >
                  <div className="fl-card-lg">
                    <h3 className="fl-settings-title">标签管理</h3>
                    <TagManager
                      tags={snapshot.tags}
                      onAdd={(tag) => session.addTag!(tag)}
                      onRemove={(tag) => session.removeTag!(tag)}
                    />
                  </div>
                </div>
              ) : null}
            </>
          ) : null}
          </>}
        </div>
      </main>
      </SyncContext.Provider>
      </NoteActionsContext.Provider>
      </ExtractBranch.Provider>
      </AiContext.Provider>
    </div>
  )
}
