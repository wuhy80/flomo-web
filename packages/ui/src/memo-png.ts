// Render one page at a time. Even the wide layout stays below 12 megapixels
// at 2×, leaving room for decoding and encoding on mobile browsers.
const SCALE = 2
const PAGE_HEIGHT = 4000
const TOO_LARGE = '笔记或图片过大，请拆分笔记或改用 PDF 导出。'

type Band = [top: number, bottom: number]

/** Split the measured document without dropping or repeating pixels. Each
 * occupied band is a block, image, table row or line of a longer paragraph.
 * Touching rows may separate, overlapping rectangles must stay together. */
export function pngPages(height: number, bands: Band[], limit = PAGE_HEIGHT): Band[] {
  if (!Number.isSafeInteger(height) || !Number.isSafeInteger(limit) || height < 1 || limit < 1) {
    throw Error('无法测量笔记尺寸，请重新打开预览。')
  }
  if (height > limit * 32) throw Error(TOO_LARGE)
  if (height <= limit) return [[0, height]]
  const occupied: Band[] = []
  for (const [top, bottom] of bands.slice().sort((a, b) => a[0] - b[0])) {
    const last = occupied.at(-1)
    if (last && top < last[1]) last[1] = Math.max(last[1], bottom)
    else occupied.push([top, bottom])
  }
  const pages: Band[] = []
  let start = 0
  let i = 0
  while (height - start > limit) {
    // Balance the final pair rather than producing a tiny last image.
    const cap = start + limit
    let end = height - start < limit * 1.5 ? Math.ceil((start + height) / 2) : cap
    while (i < occupied.length && occupied[i]![1] <= end) i++
    const band = occupied[i]
    // A screenshot taller than a page must be split. Keep both its caption
    // and the final strip of pixels on a page with enough room to read.
    if (band && band[0] < end && band[1] - band[0] <= limit) {
      if (band[1] <= cap && end - band[0] > band[1] - end) end = band[1]
      else if (band[0] > start) end = band[0]
      else end = band[1]
    }
    pages.push([start, end])
    start = end
  }
  pages.push([start, height])
  return pages
}

function layout(root: HTMLElement, width: number, height: number) {
  if (height <= PAGE_HEIGHT || height > PAGE_HEIGHT * 32) return pngPages(height, [])
  const bounds = root.getBoundingClientRect()
  // The preview may be scaled down to fit a narrow screen. PNG coordinates
  // use the original CSS pixels, independent of scroll position or scale.
  const scale = bounds.width / width
  const bands: Band[] = []
  const add = (rect: DOMRect, max = Infinity) => {
    if (!rect.height || rect.height > scale * max) return
    bands.push([Math.round((rect.top - bounds.top) / scale), Math.round((rect.bottom - bounds.top) / scale)])
  }
  for (const block of root.querySelectorAll('p, li, pre, blockquote, tr, .fl-gallery, .fl-code-wrap, .fl-footnote, .fl-outline-row')) {
    add(block.getBoundingClientRect(), PAGE_HEIGHT / 3)
  }
  for (const item of root.querySelectorAll('img, math, .fl-md-h')) add(item.getBoundingClientRect())
  const walker = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  const range = root.ownerDocument.createRange()
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    range.selectNodeContents(node)
    for (const rect of range.getClientRects()) add(rect)
  }
  return pngPages(height, bands)
}

function loadSvg(image: HTMLImageElement, url: string, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const done = (error?: unknown) => {
      clearTimeout(timeout)
      image.onload = image.onerror = null
      signal.removeEventListener('abort', abort)
      if (error) reject(error)
      else resolve()
    }
    const abort = () => done(signal.reason)
    const timeout = setTimeout(() => done(Error('生成长图超时，请减少图片数量后重试。')), 30000)
    signal.addEventListener('abort', abort, { once: true })
    image.onload = () => done()
    image.onerror = () => done(Error('浏览器无法渲染长图，请尝试使用 PDF 导出。'))
    image.src = url
  })
}

/** All content is already rendered by the memo reader, including MathML,
 * highlighted code and decrypted images. No external image requests, uploads
 * or unencrypted persistent files are needed to generate the download. */
export async function memoPng(root: HTMLElement, css: string, signal: AbortSignal): Promise<{ blob: Blob; pages: number }> {
  signal.throwIfAborted()
  const width = root.offsetWidth
  const height = root.offsetHeight
  if (!width || width > 960) throw Error('无法使用当前宽度生成长图，请重新打开预览。')
  for (const img of root.querySelectorAll('img')) {
    if (!img.src.startsWith('data:image/') || img.srcset) throw Error('图片尚未准备好，请重新生成长图。')
  }
  const pages = layout(root, width, height)
  const serializer = new XMLSerializer()
  const style = root.ownerDocument.createElement('style')
  style.textContent = css
  const html = serializer.serializeToString(style) + serializer.serializeToString(root)
  if (html.length > 32 * 1024 * 1024) throw Error(TOO_LARGE)
  const content = encodeURIComponent(html)
  const render = async ([start, end]: Band) => {
    signal.throwIfAborted()
    const canvas = root.ownerDocument.createElement('canvas')
    const image = new Image()
    canvas.width = width * SCALE
    canvas.height = (end - start) * SCALE
    try {
      const context = canvas.getContext('2d')
      if (!context) throw Error('浏览器无法创建画布，请使用 PDF 导出。')
      const head = `<svg xmlns="http://www.w3.org/2000/svg" width="${canvas.width}" height="${canvas.height}" viewBox="0 ${start} ${width} ${end - start}">` +
        `<foreignObject width="${width}" height="${height}"><div xmlns="http://www.w3.org/1999/xhtml">`
      // A data URL keeps foreignObject origin-clean when drawn on the canvas.
      await loadSvg(image, 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(head) + content +
        encodeURIComponent('</div></foreignObject></svg>'), signal)
      signal.throwIfAborted()
      context.fillStyle = '#fff'
      context.fillRect(0, 0, canvas.width, canvas.height)
      context.drawImage(image, 0, 0)
      const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png')).catch(() => null)
      signal.throwIfAborted()
      if (!blob) throw Error('无法生成长图，请使用 PDF 导出。')
      return blob
    } finally {
      image.removeAttribute('src')
      canvas.width = canvas.height = 0
    }
  }
  if (pages.length === 1) return { blob: await render(pages[0]!), pages: 1 }
  const { archiveBlob } = await import('./journal-archive.ts')
  const blob = await archiveBlob(async writer => {
    let bytes = 0
    for (const [i, page] of pages.entries()) {
      const png = await render(page)
      bytes += png.size
      if (bytes > 128 * 1024 * 1024) throw Error(TOO_LARGE)
      writer.write(String(i + 1).padStart(3, '0') + '.png', new Uint8Array(await png.arrayBuffer()))
    }
  }, () => {}, signal)
  return { blob, pages: pages.length }
}
