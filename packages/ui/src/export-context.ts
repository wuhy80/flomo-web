import { createContext } from 'react'
import type { ComponentType } from 'react'

/** Only an explicitly opened single-memo export uses eager, static rendering. */
export const ExportImage = createContext<ComponentType<{
  url: string
  alt: string
  readImage?: (ref: string) => Promise<{ bytes: Uint8Array; mime: string }>
}> | null>(null)
