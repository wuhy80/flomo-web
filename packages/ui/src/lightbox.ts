/** Order follows the rendered note, including duplicate references. A remote
 * image may still be waiting for native lazy loading when the viewer opens. */
export function imageGroup(origin: HTMLImageElement) {
  // In live Markdown, one .fl-memo-body is only one rendered row.
  const scope = origin.closest('.fl-md-live, .fl-md-preview, .fl-outline') ?? origin.closest('article.fl-memo') ??
    origin.closest('.fl-memo-body, .fl-outline, .fl-outline-reader, .fl-insight-result-body')
  const images = Array.from(scope?.querySelectorAll<HTMLImageElement>('img.fl-zoomable') ?? [])
  const index = images.indexOf(origin)
  return {
    index: index < 0 ? 0 : index,
    items: (index < 0 ? [origin] : images).map(img => ({ src: img.currentSrc || img.src, alt: img.alt })),
  }
}

/** Ignore taps and diagonal gestures. Native panning owns the full-size view. */
export function swipeStep(dx: number, dy: number) {
  if (Math.abs(dx) < 48 || Math.abs(dx) < 1.5 * Math.abs(dy)) return 0
  return dx < 0 ? 1 : -1
}
