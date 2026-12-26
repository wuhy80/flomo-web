import { fileStamp } from '@flomo/core'
import { FLOMO_CSS } from './styles.ts'

export type ExportType = 'png' | 'pdf'
export type Paper = 'A4' | 'Letter'

export function memoFilename(createdAt: string | undefined, suffix: 'png' | 'zip' | 'pdf') {
  // Avoid exposing the title, tags or vault path in the download history.
  return 'flomo-' + (createdAt ? fileStamp(new Date(createdAt)) : 'note') + '.' + suffix
}

// The same content rules go into the preview, SVG and isolated print document.
// Keep the user's Markdown structure. No app shell or active theme is exported.
export const SHEET_CSS = `
.fl-root.fl-export-sheet {
  display: block; box-sizing: border-box; flex: none; padding: 40px;
  height: auto; min-height: 0; overflow: visible; background: #fff; text-align: left;
  color-scheme: light; --flomo-text: #24312c; --flomo-text-soft: #63736b;
  --flomo-text-faint: #83908a; --flomo-blue: #3368bb; --flomo-bg-sunken: #f6f8f7;
  --flomo-green: #12814e; --flomo-border: #e2eae6; --flomo-border-strong: #d6e1db;
}
.fl-export-sheet[data-narrow=true] { padding: 26px; }
.fl-export-sheet .fl-memo-body { font-size: 16px; line-height: 1.8; }
.fl-export-sheet .fl-md-h { color: #142e21; margin: 1.15em 0 .46em; }
.fl-export-sheet .fl-md-h:first-child { margin-top: 0; }
.fl-export-sheet .fl-md-h[data-level="1"] { font-size: 1.6em; }
.fl-export-sheet .fl-md-h[data-level="2"] { font-size: 1.32em; }
.fl-export-sheet .fl-md-h[data-level="3"] { font-size: 1.14em; }
.fl-export-sheet .fl-md-table {
  display: table; width: 100%; table-layout: fixed; margin: 1em 0;
  white-space: pre-wrap; overflow-wrap: anywhere; font-size: .9em;
}
.fl-export-sheet .fl-md-table :is(th, td) { padding: .38em .62em; }
.fl-export-sheet .fl-code-wrap, .fl-export-sheet .fl-code {
  overflow: visible; white-space: pre-wrap; overflow-wrap: anywhere; word-break: break-word;
}
.fl-export-sheet .fl-code-head { border: 0; min-height: 0; padding: 9px 14px 0; }
.fl-export-sheet .fl-code-head:has(+ .fl-block-preview) { display: none; }
.fl-export-sheet .fl-code-wrap:has(.fl-block-preview) { background: none; border: none; }
.fl-export-sheet .fl-block-preview { padding: 8px 0; }
.fl-export-sheet .fl-block-preview img { max-height: none; }
.fl-export-sheet [data-export-fallback] {
  white-space: pre-wrap; overflow-wrap: anywhere; text-align: left; font: 14px/1.55 var(--flomo-mono);
}
.fl-export-sheet [data-export-fallback] > span { display: none; }
.fl-export-sheet [data-export-fallback]::before { content: attr(data-export-fallback); }
.fl-export-sheet .fl-code-head :is(small, button), .fl-export-sheet .fl-alert-head button,
.fl-export-sheet .fl-footnote > span > .fl-fn-link, .fl-export-sheet .fl-outline-image > button,
.fl-export-sheet .fl-outline-fold, .fl-export-sheet .fl-outline-spacer { display: none; }
.fl-export-sheet .fl-outline-reader { --fl-handle: 0px; --fl-step: 17px; --fl-row-size: 16px; }
.fl-export-sheet .fl-outline-reader .fl-outline-row { padding-inline-start: var(--fl-indent); }
.fl-export-sheet .fl-export-pictures { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); gap: 8px; margin-top: 16px; }
.fl-export-sheet .fl-export-pictures > :only-child { grid-column: 1 / -1; }
.fl-export-sheet .fl-export-pictures img { width: 100%; margin: 0; object-fit: contain; }
.fl-export-sheet .fl-md-img { max-height: none; height: auto; }
.fl-export-sheet[data-document=pdf] .fl-memo-body { font-size: 11pt; line-height: 1.65; }
.fl-export-sheet[data-document=pdf] .fl-md-h { margin: .95em 0 .36em; }
.fl-export-sheet[data-document=pdf] .fl-md-h:first-child { margin-top: 0; }
.fl-export-sheet[data-document=pdf] .fl-gallery .fl-md-img { max-height: 260px; object-fit: contain; }
.fl-export-sheet .fl-export-stamp {
  display: flex; gap: 12px; align-items: center; margin-top: 24px; padding-top: 15px;
  border-top: 1px solid #e2eae6; color: #6c7c74; font: 13px/1.4 var(--flomo-font); font-variant-numeric: tabular-nums;
}
.fl-export-stamp strong { margin-left: auto; font-size: 15px; line-height: 18px; color: #22392c; }
.fl-export-stamp strong::before {
  display: inline-block; content: ''; width: 9px; height: 9px; background: #18a058; margin-right: 7px; border-radius: 50%;
}
`

export const DOCUMENT_CSS = FLOMO_CSS + SHEET_CSS

export function printStyles(paper: Paper) {
  return DOCUMENT_CSS + `
    @page {
      size: ` + paper + `; margin: 15mm 16mm 16mm;
      @bottom-right { content: counter(page) " / " counter(pages); color: #6c7c74; font: 9pt sans-serif; }
    }
    html, body { margin: 0; padding: 0; }
    .fl-root.fl-export-sheet {
      width: 100% !important; padding: 0; print-color-adjust: exact; -webkit-print-color-adjust: exact;
    }
    .fl-export-sheet .fl-memo-body { orphans: 3; widows: 3; }
    .fl-export-sheet :is(.fl-md-h, .fl-code-head, .fl-alert-head, thead) { break-after: avoid; }
    .fl-export-sheet :is(tr, .fl-gallery, .fl-footnote, .fl-code-wrap, .fl-quote, .fl-block-preview, .fl-outline-row) { break-inside: avoid; }
    .fl-export-sheet .fl-md-table { overflow: visible; }
    .fl-export-sheet .fl-md-table thead { display: table-header-group; }
    .fl-root.fl-export-sheet img { break-inside: avoid; max-height: 230mm; object-fit: contain; }
    .fl-root.fl-export-sheet .fl-gallery img { max-height: 260px; }
    .fl-export-stamp { break-before: avoid; }
  `
}

/** The canvas is also a format boundary. Only decoded pixels, never the
 * original metadata, vault path or remote URL, go into a shared document. */
function picturePixels(image: HTMLImageElement, mime?: string) {
  const { naturalWidth: width, naturalHeight: height } = image
  if (!width || !height) throw Error('图片不可用')
  const factor = Math.min(1, 1440 / width, 4096 / height)
  const canvas = document.createElement('canvas')
  try {
    canvas.width = Math.max(1, Math.round(width * factor))
    canvas.height = Math.max(1, Math.round(height * factor))
    const ctx = canvas.getContext('2d')
    if (!ctx) throw Error('无法读取图片')
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
    // Pasted photos are usually stored as WebP. Expanding a few of them to
    // lossless PNGs can exhaust the export budget before we render the sheet.
    const format = mime === 'image/jpeg' || mime === 'image/webp' ? mime : 'image/png'
    const url = canvas.toDataURL(format, 0.93)
    if (!url.startsWith('data:image/')) throw Error('图片过大')
    return url
  } finally {
    canvas.width = canvas.height = 0
  }
}

export async function pictureSource(url: string, read: ((ref: string) => Promise<{ bytes: Uint8Array; mime: string }>) | undefined, signal: AbortSignal) {
  const picture = new Image()
  let local: string | undefined
  let localMime: string | undefined
  const cancel = () => picture.removeAttribute('src')
  try {
    if (/^https?:\/\//i.test(url)) {
      picture.crossOrigin = 'anonymous'
      picture.referrerPolicy = 'no-referrer'
    } else {
      if (!read) throw Error('无法读取附件')
      const { bytes, mime } = await read(url)
      signal.throwIfAborted()
      localMime = mime
      local = URL.createObjectURL(new Blob([bytes as BlobPart], { type: mime }))
    }
    signal.addEventListener('abort', cancel, { once: true })
    picture.src = local ?? url
    await picture.decode()
    signal.throwIfAborted()
    return picturePixels(picture, localMime)
  } finally {
    signal.removeEventListener('abort', cancel)
    if (local) URL.revokeObjectURL(local)
  }
}

/** Wait for actual media, highlighting and MathML, including offscreen blocks.
 * Export always uses a fresh, expanded reader with no folded or cropped text. */
export function waitForSheet(root: HTMLElement, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const observer = new MutationObserver(check)
    const finish = (reason?: Error) => {
      observer.disconnect()
      clearTimeout(timer)
      root.removeEventListener('load', check, true)
      root.removeEventListener('error', check, true)
      signal.removeEventListener('abort', cancel)
      if (reason) reject(reason)
      else resolve()
    }
    function check() {
      if (root.querySelector('[aria-busy=true]')) return
      if (Array.from(root.querySelectorAll('img')).some(img => !img.complete)) return
      finish()
    }
    const cancel = () => finish(signal.reason)
    const timer = setTimeout(() => finish(Error('部分内容加载超时，请重试。')), 30000)
    observer.observe(root, { subtree: true, attributes: true, childList: true })
    root.addEventListener('load', check, true)
    root.addEventListener('error', check, true)
    signal.addEventListener('abort', cancel, { once: true })
    check()
  })
}

/** Printed pages and PNGs cannot scroll sideways. Keep math legible or show
 * the complete TeX instead. Re-measure at each export width and font size. */
export function fitMath(root: HTMLElement) {
  const formulas = root.querySelectorAll<HTMLElement>('.fl-block-preview[data-tex], .fl-inline-math')
  for (const node of formulas) {
    node.style.removeProperty('font-size')
    delete node.dataset.exportFallback
  }
  for (const node of formulas) {
    if (!node.clientWidth || node.scrollWidth <= node.clientWidth + 1 || !node.querySelector('math')) continue
    // MathML glyphs and spacing round independently. Leave some headroom
    // and re-check the real width rather than assuming linear scaling.
    const width = node.clientWidth
    let size = parseFloat(getComputedStyle(node).fontSize)
    for (let attempt = 0; attempt < 3 && size > 10; attempt++) {
      size = Math.max(10, size * width / node.scrollWidth * 0.96)
      node.style.fontSize = size + 'px'
      if (node.scrollWidth <= node.clientWidth + 1) break
    }
    if (node.scrollWidth <= node.clientWidth + 1) continue
    node.style.removeProperty('font-size')
    node.dataset.exportFallback = node.dataset.tex ?? node.title
  }
}

/** Clone only this sheet. Remove action labels and interactive metadata before
 * serialization, including the hidden clipboard and outline controls. */
export function staticSheet(root: HTMLElement) {
  const sheet = root.cloneNode(true) as HTMLElement
  sheet.querySelectorAll('.fl-code-head button, .fl-code-head small, .fl-alert-head button, .fl-footnote > span > .fl-fn-link, .fl-outline-image > button, .fl-outline-fold, .fl-outline-spacer')
    .forEach(control => control.remove())
  for (const literal of sheet.querySelectorAll<HTMLElement>('[data-export-fallback]')) {
    literal.textContent = literal.dataset.exportFallback!
    literal.dataset.exportFallback = ''
  }
  const originals = root.querySelectorAll('img')
  for (const [index, img] of sheet.querySelectorAll('img').entries()) {
    if (img.src.startsWith('data:image/')) continue
    // Diagram previews are generated as temporary blob URLs.
    img.src = picturePixels(originals[index]!)
  }
  for (const item of sheet.querySelectorAll('[data-tex], [data-wiki], [title], [id], [tabindex]')) {
    for (const attr of ['data-tex', 'data-wiki', 'title', 'id', 'tabindex']) item.removeAttribute(attr)
  }
  for (const input of sheet.querySelectorAll('input[type=checkbox]')) {
    input.replaceWith((input as HTMLInputElement).checked ? '☑' : '☐')
  }
  return sheet
}

/** Print an independent document instead of hiding parts of the live vault.
 * The iframe stays mounted until the dialog closes, including for asynchronous
 * print previews on mobile. Native printing preserves selectable Chinese text. */
export async function preparePrint(frame: HTMLIFrameElement, sheet: HTMLElement, paper: Paper, title: string) {
  const doc = frame.contentDocument
  if (!doc) throw Error('浏览器无法创建打印预览。')
  doc.documentElement.lang = 'zh-CN'
  const style = doc.createElement('style')
  style.textContent = printStyles(paper)
  doc.head.replaceChildren(style)
  doc.title = title
  doc.body.replaceChildren(sheet)
  await Promise.all(Array.from(doc.images, img => img.decode()))
  await doc.fonts.ready
}

export const DIALOG_CSS = `
.fl-root .fl-export {
  padding: 0; border: 1px solid var(--flomo-border); border-radius: 16px; overflow: hidden;
  max-height: 94dvh; max-width: 96vw; width: min(780px, 94vw); margin: auto;
  background: var(--flomo-bg); color: var(--flomo-text); font: 14px/1.5 var(--flomo-font);
  box-shadow: 0 16px 72px #0002;
}
.fl-export::backdrop { background: #15221e61; }
.fl-export-panel { display: flex; flex-direction: column; max-height: 91dvh; }
.fl-export-panel > header, .fl-export-options, .fl-export-panel > footer, .fl-export-actions {
  display: flex; align-items: center; gap: 12px; flex-wrap: wrap;
}
.fl-export-panel > header { padding: 15px 20px 0; }
.fl-export-panel h2 { margin: 0; font-size: 16px; font-weight: 600; }
.fl-export-modes { display: flex; background: var(--flomo-bg-sunken); border: 1px solid var(--flomo-border); padding: 3px; border-radius: 9px; margin: auto; }
.fl-export-modes button, .fl-export-close {
  border: 0; background: none; font: inherit; color: var(--flomo-text-soft); border-radius: 6px; padding: 4px 18px; cursor: pointer;
}
.fl-export-modes button:focus-visible, .fl-export-close:focus-visible {
  outline: 2px solid var(--flomo-green); outline-offset: 1px;
}
.fl-export-modes button[aria-pressed=true] { background: var(--flomo-bg); color: var(--flomo-green); font-weight: 600; box-shadow: 0 1px 5px #142a231f; }
.fl-export-close { padding: 8px; line-height: 1; }
.fl-export-close:hover { background: var(--flomo-hover); color: var(--flomo-text); }
.fl-export-options { padding: 12px 20px; font-size: 13px; gap: 16px; }
.fl-export-options select { padding: 6px 9px; color: inherit; background: var(--flomo-bg); font: inherit; border-radius: 7px; border: 1px solid var(--flomo-border-strong); }
.fl-export-options label { display: inline-flex; align-items: center; gap: 5px; cursor: pointer; }
.fl-export-options input { accent-color: var(--flomo-green); margin: 0; }
.fl-export-viewport {
  min-height: 70px; overflow: auto; overscroll-behavior: contain; padding-block: 20px;
  background: #edf1ef; border-block: 1px solid var(--flomo-border);
}
.fl-export-size { position: relative; margin-inline: auto; overflow: clip; box-shadow: 0 2px 8px #15221e12; }
.fl-export-size > .fl-export-sheet { transform-origin: left top; }
.fl-export-panel > footer { padding: 14px 20px; }
.fl-export-actions { margin-left: auto; gap: 8px; }
.fl-export-info { color: var(--flomo-text-soft); font-size: 12.5px; flex: 1 1 185px; }
.fl-export-info > div { color: #a65b16; }
.fl-export-staging, .fl-export-print { position: fixed; left: -20000px; top: 0; pointer-events: none; border: 0; width: 800px; height: 1000px; }
@media (max-width: 560px) {
  .fl-export-panel > header { padding: 12px 12px 0; }
  .fl-export-panel > footer, .fl-export-options { padding: 10px 12px; gap: 8px 12px; }
  .fl-export-actions .fl-button { padding: 8px 10px; }
  .fl-export-modes button { padding: 5px 13px; }
  .fl-export-viewport { padding-block: 12px; }
}
`
