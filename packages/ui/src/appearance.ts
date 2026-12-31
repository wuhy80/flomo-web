import { browserCacheArea } from './cache-area.ts'

/**
 * How the app looks, as opposed to what it holds: light or dark, and how large
 * and how wide the reading text runs.
 *
 * None of this belongs to the vault. It lives in this browser only, and every
 * value has a default that needs no storage at all.
 *
 * @module @flomo/ui/appearance
 */

/** `system` follows the operating system; the other two force one side. */
export type ThemePreference = 'system' | 'light' | 'dark'

/** What a {@link ThemePreference} comes to on this device right now. */
export type ResolvedTheme = 'light' | 'dark'

/** `standard` keeps a line to a readable length; `wide` fills the column. */
export type LineWidth = 'standard' | 'wide'

export interface Appearance {
  theme: ThemePreference
  /** Reading and writing size in px. The interface around the text keeps its own size. */
  fontSize: number
  /** Line box as a multiple of {@link Appearance.fontSize}. */
  lineHeight: number
  lineWidth: LineWidth
}

export const THEMES = ['system', 'light', 'dark'] as const
export const FONT_SIZES = [14, 15, 16, 17, 18] as const
export const LINE_HEIGHTS = [1.6, 1.7, 1.78, 1.9, 2] as const
export const LINE_WIDTHS = ['standard', 'wide'] as const

export const DEFAULT_APPEARANCE: Appearance = {
  theme: 'system',
  fontSize: 15,
  lineHeight: 1.78,
  lineWidth: 'standard',
}

/** How many characters a `standard` line is given, at whatever size the text is. */
const MEASURE_CHARACTERS = 46

const STORAGE_KEY = 'flomo-sim:appearance:v1'
type AppearanceStorage = Pick<Storage, 'getItem' | 'setItem'>

function oneOf<T extends string | number>(value: unknown, options: readonly T[], fallback: T): T {
  return options.includes(value as T) ? (value as T) : fallback
}

/** Drop anything storage or a caller should not have been able to put in. */
function normalize(value: Appearance): Appearance {
  return {
    theme: oneOf(value.theme, THEMES, DEFAULT_APPEARANCE.theme),
    fontSize: oneOf(value.fontSize, FONT_SIZES, DEFAULT_APPEARANCE.fontSize),
    lineHeight: oneOf(value.lineHeight, LINE_HEIGHTS, DEFAULT_APPEARANCE.lineHeight),
    lineWidth: oneOf(value.lineWidth, LINE_WIDTHS, DEFAULT_APPEARANCE.lineWidth),
  }
}

export function loadAppearance(area: AppearanceStorage = browserCacheArea()): Appearance {
  try {
    return normalize({ ...DEFAULT_APPEARANCE, ...JSON.parse(area.getItem(STORAGE_KEY) ?? 'null') })
  } catch {
    return { ...DEFAULT_APPEARANCE }
  }
}

/** The browser cache tolerates unavailable storage. Verify before showing a success message. */
export function saveAppearance(value: Appearance, area: AppearanceStorage = browserCacheArea()): boolean {
  try {
    const json = JSON.stringify(normalize(value))
    area.setItem(STORAGE_KEY, json)
    return area.getItem(STORAGE_KEY) === json
  } catch {
    return false
  }
}

function systemPrefersDark(): boolean {
  return typeof globalThis.matchMedia === 'function' && globalThis.matchMedia('(prefers-color-scheme: dark)').matches
}

export function resolvedTheme(theme: ThemePreference, systemDark = systemPrefersDark()): ResolvedTheme {
  if (theme === 'system') return systemDark ? 'dark' : 'light'
  return theme
}

/**
 * Put an appearance on the page.
 *
 * The theme becomes an attribute that the stylesheet keys its dark palette on,
 * and the text metrics become properties the roots inherit. Both go on the
 * document element rather than on each `.fl-root`, because the roots are
 * several — the gate and the feed each render their own — and all of them must
 * agree. Nothing outside `.fl-root` reads either, so a host that embeds the
 * panel is left alone.
 * @param value - the appearance to show.
 * @param doc - the document; defaults to this one.
 * @returns the theme that was applied.
 */
export function applyAppearance(
  value: Appearance,
  doc: Document | undefined = globalThis.document,
): ResolvedTheme {
  const appearance = normalize(value)
  const theme = resolvedTheme(appearance.theme)
  const root = doc?.documentElement
  if (root) {
    root.dataset.flomoTheme = theme
    root.style.setProperty('--flomo-font-size', `${appearance.fontSize}px`)
    root.style.setProperty('--flomo-leading', String(appearance.lineHeight))
    root.style.setProperty(
      '--flomo-measure',
      appearance.lineWidth === 'wide' ? 'none' : `${appearance.fontSize * MEASURE_CHARACTERS}px`,
    )
  }
  return theme
}

let current: Appearance | undefined
const listeners = new Set<() => void>()

/** The appearance in effect, read from storage the first time it is asked for. */
export function appearanceSnapshot(): Appearance {
  current ??= loadAppearance()
  return current
}

function announce(): void {
  applyAppearance(appearanceSnapshot())
  for (const listener of listeners) listener()
}

let watching = false

/** The system flipping its theme, or another tab changing it, moves everyone. */
function watch(): void {
  if (watching) return
  watching = true
  if (typeof globalThis.matchMedia === 'function') {
    globalThis.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', announce)
  }
  globalThis.addEventListener?.('storage', (event) => {
    if (event.key !== STORAGE_KEY) return
    current = loadAppearance()
    announce()
  })
}

export function subscribeAppearance(listener: () => void): () => void {
  watch()
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Change part of the appearance: saved, put on the page, and announced. */
export function changeAppearance(patch: Partial<Appearance>): boolean {
  current = normalize({ ...appearanceSnapshot(), ...patch })
  const saved = saveAppearance(current)
  announce()
  return saved
}
