import { useEffect, useRef, useState } from 'react'

/** Defer the network read itself. Native lazy loading starts too late for blob URLs. */
export function useVaultImage(mediaRef: string,
  readImage: (ref: string) => Promise<{ bytes: Uint8Array; mime: string }>) {
  const placeholder = useRef<HTMLSpanElement>(null)
  const [near, setNear] = useState(typeof IntersectionObserver === 'undefined')
  const [src, setSrc] = useState<string | null>(null)
  const [failure, setFailure] = useState<string | null>(null)

  useEffect(() => {
    if (near || !placeholder.current) return
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) {
        observer.disconnect()
        setNear(true)
      }
    }, { rootMargin: '480px' })
    observer.observe(placeholder.current)
    return () => observer.disconnect()
  }, [near])

  useEffect(() => {
    if (!near) return
    let revoked: string | null = null
    let live = true
    readImage(mediaRef).then(({ bytes, mime }) => {
      if (!live) return
      revoked = URL.createObjectURL(new Blob([bytes as unknown as BlobPart], { type: mime }))
      setSrc(revoked)
      setFailure(null)
    }).catch((error: unknown) => {
      if (live) setFailure(error instanceof Error ? error.message : String(error))
    })
    return () => {
      live = false
      if (revoked) URL.revokeObjectURL(revoked)
    }
  }, [near, mediaRef, readImage])

  return { src, failure, placeholder }
}
