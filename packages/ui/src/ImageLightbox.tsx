/**
 * Full-screen preview for an inline image.
 *
 * The feed caps an image at 420px tall so a screenshot cannot push the next
 * memo off the screen; that cap is right for reading and wrong for looking, so
 * a click opens the same picture over the page, first fitted to the viewport and
 * then — on a second click — at its natural size for the details a thumbnail
 * cannot show.
 *
 * The zoom request travels through context rather than props because the image
 * can sit deep inside a list, a quote or a bold run: threading one callback
 * through every recursive renderer in `MarkdownBody` would touch six signatures
 * to serve one behaviour.
 *
 * @module @flomo/ui/ImageLightbox
 */

import type * as React from 'react'
import { createContext, useContext, useEffect, useState } from 'react'

/** Ask the surrounding body to show an image full-screen. */
export type ZoomImage = (src: string, alt: string) => void

/** Provided by {@link MarkdownBody}; null where zooming is not wired (AI insights). */
export const ImageZoomContext = createContext<ZoomImage | null>(null)

/**
 * The zoom opener for the nearest body, if any.
 * @returns the opener, or null when this renderer has no lightbox.
 */
export function useImageZoom(): ZoomImage | null {
  return useContext(ImageZoomContext)
}

export interface ImageLightboxProps {
  /** The already-resolved source: a blob URL for vault media, or a web URL. */
  src: string
  /** The alt text, doubled as the dialog's accessible name. */
  alt: string
  /** Close the overlay. */
  onClose: () => void
}

/**
 * The overlay itself.
 * @param props - the image and the close handler.
 * @returns the dialog element.
 */
export function ImageLightbox({ src, alt, onClose }: ImageLightboxProps): React.ReactElement {
  const [natural, setNatural] = useState(false)

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    // The page behind must not scroll while a full-screen picture owns the
    // viewport — on a phone that reads as the image itself moving.
    const previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      window.removeEventListener('keydown', onKey)
      document.body.style.overflow = previous
    }
  }, [onClose])

  return (
    <div
      className="fl-lightbox"
      role="dialog"
      aria-modal="true"
      aria-label={alt === '' ? '图片预览' : alt}
      data-natural={natural ? 'true' : 'false'}
      onClick={onClose}
    >
      <img
        src={src}
        alt={alt}
        onClick={(event) => {
          // Toggling here must not also close: the click already did its job.
          event.stopPropagation()
          setNatural((current) => !current)
        }}
      />
      <span className="fl-lightbox-hint">
        {natural ? '点击图片还原 · 点击空白或 Esc 关闭' : '点击图片看原始尺寸 · 点击空白或 Esc 关闭'}
      </span>
    </div>
  )
}
