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

/**
 * Downscale an image through a canvas so a phone photo does not become a
 * multi-megabyte upload.
 * @param bitmap - the decoded image.
 * @param mime - the output MIME type.
 * @returns the re-encoded bytes, and whether anything was downscaled.
 */
async function downscale(bitmap: ImageBitmap, mime: string): Promise<Uint8Array | null> {
  const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height))
  if (scale >= 1) return null
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(bitmap.width * scale)
  canvas.height = Math.round(bitmap.height * scale)
  const context = canvas.getContext('2d')
  if (context === null) return null
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, mime === 'image/png' ? 'image/png' : 'image/jpeg', 0.85),
  )
  if (blob === null) return null
  return new Uint8Array(await blob.arrayBuffer())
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
  try {
    const bitmap = await createImageBitmap(file)
    const smaller = await downscale(bitmap, mime)
    if (smaller !== null) {
      bytes = smaller
      mime = mime === 'image/png' ? 'image/png' : 'image/jpeg'
    }
    bitmap.close()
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
