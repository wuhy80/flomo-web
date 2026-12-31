/**
 * The appearance in effect, and the way to change it.
 *
 * @module @flomo/ui/useAppearance
 */

import { useMemo, useSyncExternalStore } from 'react'

import { appearanceSnapshot, changeAppearance, DEFAULT_APPEARANCE, subscribeAppearance } from './appearance.ts'
import type { Appearance } from './appearance.ts'

/**
 * Read the appearance and change part of it.
 * @returns the current appearance and a function that changes it.
 */
export function useAppearance(): readonly [Appearance, (patch: Partial<Appearance>) => boolean] {
  const appearance = useSyncExternalStore(subscribeAppearance, appearanceSnapshot, () => DEFAULT_APPEARANCE)
  return useMemo(() => [appearance, changeAppearance] as const, [appearance])
}
