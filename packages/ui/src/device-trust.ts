/**
 * Device trust for automatic unlock.
 *
 * After one successful password entry the *derived key* — never the password —
 * may rest in `localStorage` with an expiry, so a refresh unlocks silently
 * instead of asking again. The key is stored in the recovery code's format,
 * which is the least secret thing that still opens the vault: it unlocks this
 * one repository and nothing else, so a password the user reuses elsewhere is
 * never on disk.
 *
 * The trade-off is stated plainly: with trust on, whoever can read the
 * browser's storage can read the notes. That is the same surface the PAT
 * already lives in. The gate offers a duration and an option to skip storage.
 *
 * @module @flomo/ui/device-trust
 */

import type { UnlockOptions } from './session.ts'

/** Default lifetime of a remembered key. */
export const TRUST_DAYS = 3

/** A finite sentinel keeps the existing numeric expiry format readable. */
export const TRUST_UNTIL_LOCK = Number.MAX_SAFE_INTEGER

/** `localStorage` key holding the trusted entry. */
const STORAGE_KEY = 'flomo-sim:trust:v1'
const MANUAL_KEY = 'flomo-sim:manual-unlock:v1'

/** What one remembered unlock looks like on disk. */
export interface DeviceTrust {
  /** Base64 of the raw vault key — the recovery code's format, not the password. */
  key: string
  /** Epoch milliseconds when the trust lapses. */
  expires: number
}

/** The slice of `Storage` this module needs, so a test can inject a stand-in. */
export type TrustArea = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

/** Keep an opt-out across visits. Longer grants always require a fresh choice. */
export function defaultTrustDays(area: TrustArea | undefined = defaultArea()): typeof TRUST_DAYS | 'never' {
  try {
    return area?.getItem(MANUAL_KEY) === '1' ? 'never' : TRUST_DAYS
  } catch {
    return 'never'
  }
}

/** Also use manual unlock the next time the gate appears. No key is retained. */
export function disableTrust(area: TrustArea | undefined = defaultArea()): void {
  clearTrust(area)
  try {
    area?.setItem(MANUAL_KEY, '1')
  } catch {
    // A disabled storage area already forces manual unlock.
  }
}

/**
 * Read the trusted entry, if it is present and still young.
 *
 * An expired entry is removed on the way out: leaving it behind would make the
 * next `saveTrust` look like a refresh of a dead grant.
 * @param area - storage to read; defaults to the browser's `localStorage`.
 * @returns the trusted key and expiry, or null when absent/expired/unreadable.
 */
export function loadTrust(area: TrustArea | undefined = defaultArea()): DeviceTrust | null {
  if (area === undefined) return null
  try {
    const raw = area.getItem(STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<DeviceTrust>
    if (typeof parsed.key !== 'string' || !parsed.key ||
      typeof parsed.expires !== 'number' || !Number.isSafeInteger(parsed.expires)) return null
    if (parsed.expires <= Date.now()) {
      area.removeItem(STORAGE_KEY)
      return null
    }
    return { key: parsed.key, expires: parsed.expires }
  } catch {
    return null
  }
}

/**
 * Remember the derived key for the chosen duration.
 * @param key - base64 of the raw vault key.
 * @param area - storage to write; defaults to the browser's `localStorage`.
 * @param now - reference instant, for tests.
 * @param days - duration, or until explicitly locked or disconnected.
 */
export function saveTrust(
  key: string,
  area: TrustArea | undefined = defaultArea(),
  now: number = Date.now(),
  days: UnlockOptions['trustDays'] = TRUST_DAYS,
): void {
  if (area === undefined) return
  try {
    const expires = days === 'always' ? TRUST_UNTIL_LOCK : now + days * 86_400_000
    const trust: DeviceTrust = { key, expires }
    area.setItem(STORAGE_KEY, JSON.stringify(trust))
    area.removeItem(MANUAL_KEY)
  } catch {
    // A failed replacement must not leave a longer grant active.
    clearTrust(area)
  }
}

/** Apply a manual unlock choice. Automatic unlocks do not renew a grant. */
export function rememberUnlock(key: string, options?: UnlockOptions, area?: TrustArea): void {
  if (options?.remember === true) saveTrust(key, area, Date.now(), options.trustDays)
  else if (options?.remember === false) disableTrust(area)
}

/**
 * Forget the trusted key — used when it no longer opens the vault, and by a
 * host that wants a hard sign-out.
 * @param area - storage to clear; defaults to the browser's `localStorage`.
 */
export function clearTrust(area: TrustArea | undefined = defaultArea()): void {
  if (area === undefined) return
  try {
    area.removeItem(STORAGE_KEY)
  } catch {
    // Nothing to do; the entry could not be read in the first place.
  }
}

/**
 * The browser's storage, or undefined where there is none (tests, SSR).
 * @returns the storage area, or undefined.
 */
function defaultArea(): TrustArea | undefined {
  try {
    return globalThis.localStorage
  } catch {
    return undefined
  }
}
