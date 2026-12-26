/**
 * Turning a paste (or a file pick) into vault media.
 *
 * A clipboard can hand an image over in three different shapes, and which one
 * arrives depends on where the copy came from rather than on anything this app
 * controls:
 *
 * - a real `File` (screenshots, "copy image" in most browsers);
 * - a `data:` URL inside the copied HTML (web apps that render from a canvas);
 * - an `http(s)` URL (copying an image from a page, or from an office suite that
 *   keeps the picture remote).
 *
 * All three should end up as an attachment in the vault, so the note does not
 * depend on the source staying online. The only fallback is a markdown link for
 * a remote image that refuses to be fetched (CORS), because a broken upload
 * should never lose what the user pasted.
 *
 * @module @flomo/ui/image-attach
 */

/** Longest image edge kept from a paste or pick; larger ones are scaled down. */
export const MAX_EDGE = 2048

/** Largest raw image accepted, in bytes; pastes beyond it are refused. */
export const MAX_BYTES = 8 * 1024 * 1024

/**
 * Re-encoded images above this size get a second pass at lower quality.
 * Chosen well below the 8MB refusal line so a big photo still lands safely.
 */
const TARGET_BYTES = 1.5 * 1024 * 1024

/** WebP quality for the first pass; good for screenshots, still small. */
const QUALITY = 0.82

/** One image that passed validation and downscaling, awaiting upload. */
export interface PreparedImage {
  bytes: Uint8Array
  mime: string
}

/** One image lifted from a paste, before any network work. */
export type PastedImage =
  /** A real clipboard file: the easy case. */
  | { kind: 'file'; file: File }
  /** A `data:` URL that came in through the copied HTML. */
  | { kind: 'data-url'; url: string }
  /** A remote image URL; fetching may fail on CORS. */
  | { kind: 'remote-url'; url: string }

/** Attach at the original selection without overwriting text typed during the upload. */
export function insertImageAt(text: string, before: string, from: number, to: number, markdown: string) {
  if (text !== before) {
    if (text.startsWith(before.slice(0, from)) && text.endsWith(before.slice(to))) {
      // Typing at the paste point already replaced the selection.
      if (text.length < from + before.length - to) return null
      if (!text.startsWith(before.slice(0, to))) to = from
    } else if (text.endsWith(before.slice(from)) && from > 0) {
      const delta = text.length - before.length
      from += delta
      to += delta
    } else if (!text.startsWith(before.slice(0, to))) return null
  }
  const prefix = text.slice(0, from)
  // Without a separator a tag absorbs the whole image and a URL absorbs its '!'.
  if (/(?:#|https?:\/\/)\S*$/i.test(prefix)) markdown = ' ' + markdown
  return { text: prefix + markdown + text.slice(to), caret: from + markdown.length }
}

/**
 * Re-encode an image through a canvas so what gets encrypted stays small.
 *
 * Two savings stack here. Scaling caps the pixel count for a phone photo, and
 * WebP replaces the source encoding — a PNG screenshot typically shrinks to
 * roughly a quarter, while alpha (the reason the screenshot was a PNG) is
 * preserved. Browsers that cannot encode WebP hand the PNG back, which is
 * detected by its type and retried as JPEG (or left as PNG when the source may
 * carry transparency). A result no smaller than the source is discarded by the
 * caller, so re-encoding never makes the stored file bigger.
 * @param bitmap - the decoded image.
 * @param mime - the source MIME type.
 * @returns the candidate bytes and scale, or null when the canvas is unavailable.
 */
async function reencode(
  bitmap: ImageBitmap,
  mime: string,
): Promise<{ bytes: Uint8Array; mime: string; scaled: boolean } | null> {
  const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(bitmap.width * scale))
  canvas.height = Math.max(1, Math.round(bitmap.height * scale))
  const context = canvas.getContext('2d')
  if (context === null) return null
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)

  const toBlob = (type: string, quality?: number): Promise<Blob | null> =>
    new Promise((resolve) => canvas.toBlob(resolve, type, quality))

  let blob = await toBlob('image/webp', QUALITY)
  if (blob === null || blob.type !== 'image/webp') {
    // No WebP encoder: JPEG is the small answer for opaque sources, PNG stays
    // only where the source was PNG (it may have an alpha channel to keep).
    blob = mime === 'image/png' ? await toBlob('image/png') : await toBlob('image/jpeg', 0.85)
  }
  if (blob === null) return null

  let bytes = new Uint8Array(await blob.arrayBuffer())
  // Still heavy after the first pass: drop quality before giving up the pixels.
  for (const quality of [0.65, 0.5]) {
    if (bytes.length <= TARGET_BYTES || blob.type === 'image/png') break
    const smaller = await toBlob(blob.type, quality)
    if (smaller === null) break
    const next = new Uint8Array(await smaller.arrayBuffer())
    if (next.length >= bytes.length) break
    bytes = next
    blob = smaller
  }
  return { bytes, mime: blob.type, scaled: scale < 1 }
}

/**
 * Encode a trial variant of an already-decrypted image, for the stats panel.
 *
 * Never stores anything: the caller compares the result with the current bytes
 * to answer "what if quality were 0.70" or "what if the long edge were 1600".
 * Formats that are never re-encoded (GIF, SVG) and anything the browser cannot
 * decode return null, which callers treat as "no change".
 * @param bytes - the decrypted image bytes.
 * @param mime - their MIME type.
 * @param edge - the longest edge for this trial.
 * @param quality - the WebP quality for this trial.
 * @returns the encoded bytes, or null when no estimate is possible.
 */
export async function trialEncode(
  bytes: Uint8Array,
  mime: string,
  edge: number,
  quality: number,
): Promise<Uint8Array | null> {
  if (mime === 'image/gif' || mime === 'image/svg+xml') return null
  try {
    const bitmap = await createImageBitmap(new Blob([bytes as unknown as BlobPart], { type: mime }))
    const scale = Math.min(1, edge / Math.max(bitmap.width, bitmap.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(bitmap.width * scale))
    canvas.height = Math.max(1, Math.round(bitmap.height * scale))
    const context = canvas.getContext('2d')
    if (context === null) {
      bitmap.close()
      return null
    }
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    bitmap.close()
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/webp', quality),
    )
    if (blob === null || blob.type !== 'image/webp') return null
    return new Uint8Array(await blob.arrayBuffer())
  } catch {
    return null
  }
}

/**
 * Turn a picked or pasted file into uploadable bytes.
 * @param file - the image file.
 * @returns the bytes and MIME, or a human-readable refusal.
 */
export async function prepareImage(file: File): Promise<PreparedImage | string> {
  if (!file.type.startsWith('image/')) return '只能添加图片文件。'
  if (file.size > MAX_BYTES) return '图片超过 8MB，请压缩后再试。'
  let bytes = new Uint8Array(await file.arrayBuffer())
  let mime = file.type
  // An animated GIF or a vector is a format, not just pixels: re-encoding would
  // flatten the animation or rasterize the SVG. Keep those byte-for-byte.
  if (mime === 'image/gif' || mime === 'image/svg+xml') return { bytes, mime }
  try {
    const bitmap = await createImageBitmap(file)
    const out = await reencode(bitmap, mime)
    bitmap.close()
    if (out !== null && (out.bytes.length < bytes.length || out.scaled)) {
      bytes = out.bytes
      mime = out.mime
    }
  } catch {
    // Undecodable or no canvas: the raw bytes are still worth a try.
  }
  return { bytes, mime }
}

/**
 * Pull every `<img src>` out of a fragment of copied HTML.
 *
 * A regex rather than a `DOMParser` on purpose: this also runs in tests and in
 * the host half of the plugin, where there is no DOM. Copied HTML is a bag of
 * attributes, not something this app renders, so the loose match is enough.
 * @param html - the `text/html` clipboard flavour.
 * @returns the source attributes, in document order.
 */
export function imageSourcesInHtml(html: string): string[] {
  const sources: string[] = []
  const pattern = /<img\b[^>]*?\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi
  for (const match of html.matchAll(pattern)) {
    const src = match[1] ?? match[2] ?? match[3] ?? ''
    if (src !== '') sources.push(src.replace(/&amp;/g, '&'))
  }
  return sources
}

/**
 * Classify one source string from copied HTML.
 * @param src - the `src` attribute.
 * @returns the pasted image, or null when it is not an image source.
 */
function classifySource(src: string): PastedImage | null {
  if (src.startsWith('data:image/')) return { kind: 'data-url', url: src }
  if (/^https?:\/\//i.test(src)) return { kind: 'remote-url', url: src }
  return null
}

/**
 * Read every image a paste carries, in whatever shape the clipboard used.
 *
 * `items` is preferred over `files` because some browsers only populate one of
 * the two; the HTML flavour is only consulted when neither produced anything,
 * which is exactly the "copied from a web app" case.
 * @param data - the paste event's `clipboardData`.
 * @returns the images, files first.
 */
export function readClipboardImages(data: DataTransfer | null): PastedImage[] {
  if (data === null) return []

  const out: PastedImage[] = []
  for (const item of [...(data.items ?? [])]) {
    if (item.kind !== 'file' || !item.type.startsWith('image/')) continue
    const file = item.getAsFile()
    if (file !== null) out.push({ kind: 'file', file })
  }
  if (out.length === 0) {
    for (const file of [...(data.files ?? [])]) {
      if (file.type.startsWith('image/')) out.push({ kind: 'file', file })
    }
  }
  if (out.length > 0) return out

  let html = ''
  try {
    html = data.getData('text/html')
  } catch {
    return out
  }
  if (html === '') return out
  for (const src of imageSourcesInHtml(html)) {
    const image = classifySource(src)
    if (image !== null) out.push(image)
  }
  return out
}

/**
 * Fetch a pasted `data:` or remote image into a `File` so it can be uploaded.
 * @param url - the source URL.
 * @returns the file, or null when the source cannot be read (CORS, offline).
 */
export async function fileFromImageUrl(url: string): Promise<File | null> {
  try {
    const response = await fetch(url)
    if (!response.ok) return null
    const blob = await response.blob()
    if (!blob.type.startsWith('image/')) return null
    const name = url.startsWith('data:') ? `pasted.${extensionOf(blob.type)}` : nameOf(url)
    return new File([blob], name, { type: blob.type })
  } catch {
    return null
  }
}

/**
 * Guess a file extension for a MIME type.
 * @param mime - the image MIME type.
 * @returns an extension without the dot.
 */
function extensionOf(mime: string): string {
  const known = mime.replace('image/', '').replace('+xml', '')
  if (known === 'jpeg') return 'jpg'
  return known === '' ? 'png' : known
}

/**
 * Take the last path segment of a URL as a filename.
 * @param url - the remote image URL.
 * @returns a filename, possibly with a query string stripped.
 */
function nameOf(url: string): string {
  try {
    const path = new URL(url).pathname
    const last = path.slice(path.lastIndexOf('/') + 1)
    return last === '' ? 'pasted.png' : decodeURIComponent(last)
  } catch {
    return 'pasted.png'
  }
}
