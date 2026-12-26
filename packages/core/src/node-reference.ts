import type { OutlineRow } from './outline.ts'
import { originalImageRefs } from './archive.ts'

/** A portable locator, without putting diary text or diary tags in the referring memo. */
export interface NodeAddress { day: string; at: number; token: string }

function textKey(text: string): string {
  let value = 0
  for (const c of originalImageRefs(text).trim()) value = (Math.imul(value, 31) + c.codePointAt(0)!) >>> 0
  return value.toString(36)
}

export function addressOf(day: string, rows: readonly OutlineRow[], at: number): NodeAddress {
  return { day, at, token: textKey(rows[at]!.text) }
}

export function findAddress(rows: readonly OutlineRow[], address: NodeAddress) {
  if (rows[address.at] && textKey(rows[address.at]!.text) === address.token) return address.at
  const matches = rows.flatMap((r, i) => textKey(r.text) === address.token ? [i] : [])
  return matches.length === 1 ? matches[0]! : -1
}

export function nodeRef({ day, at, token }: NodeAddress) {
  return `@[diary:${day}:${at}:${token}]`
}

export function readNodeRef(value: string): NodeAddress | null {
  const parts = /^diary:(\d{4}-\d{2}-\d{2}):(\d+):([0-9a-z]+)$/.exec(value)
  if (!parts) return null
  const date = new Date(parts[1]! + 'T12:00Z')
  if (!Number.isFinite(+date) || date.toISOString().slice(0, 10) !== parts[1]) return null
  return { day: parts[1]!, at: Number(parts[2]), token: parts[3]! }
}
