import { isInsideFence } from '@flomo/core'

/** Read inert clipboard markup. Nothing from it is mounted in the document. */
export function mixedClipboard(data: DataTransfer, count: number) {
  const text = data.getData('text/plain').replace(/\r\n?/g, '\n')
  const plain = Array.from(data.files).some(file => file.name === text.trim()) ? '' : text
  const html = data.getData('text/html')
  if (!html) return plain.trim() && !/^https?:\/\/\S+$/.test(plain) ? [plain + '\n', ...Array<string>(count).fill('')] : null
  const template = document.createElement('template')
  template.innerHTML = html
  const parts = ['']
  const append = (s: string) => { parts[parts.length - 1] += s }
  const newline = () => { if (parts.at(-1) && !parts.at(-1)!.endsWith('\n')) append('\n') }
  const visit = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) { append((node.textContent ?? '').replace(/\s+/g, ' ')); return }
    if (!(node instanceof Element)) return
    if (node.matches('style,script,head,title,iframe,object,noscript,svg,template')) return
    if (node.matches('br')) return append('\n')
    if (node.matches('img')) {
      if (parts.length <= count) { newline(); parts.push('\n') }
      return
    }
    const block = node.matches('div,p,li,ul,ol,pre,blockquote,h1,h2,h3,h4,h5,h6,tr,section,article,figure,figcaption')
    if (block) newline()
    node.childNodes.forEach(visit)
    if (block) newline()
  }
  template.content.childNodes.forEach(visit)
  if (!parts.join('').trim()) {
    if (!plain.trim() || /^https?:\/\/\S+$/.test(plain)) return null
    return [plain + '\n', ...Array<string>(count).fill('')]
  }
  while (parts.length <= count) { newline(); parts.push('') }
  parts[0] = parts[0]!.trimStart()
  parts[count] = parts[count]!.trimEnd()
  return parts
}

export function pasteLink(el: HTMLTextAreaElement, text: string) {
  const { value, selectionStart: from, selectionEnd: to } = el
  const label = value.slice(from, to)
  if (!label.trim() || /[\n\[\]▧]/.test(label) || !/^https?:\/\/[^\s<>]+$/i.test(text.trim()) || isInsideFence(value, from)) return null
  const prefix = value.slice(value.lastIndexOf('\n', from - 1) + 1, from)
  if ((prefix.match(/`/g)?.length ?? 0) % 2 || prefix.endsWith('[')) return null
  try { new URL(text.trim()) } catch { return null }
  const url = text.trim().replaceAll('(', '%28').replaceAll(')', '%29')
  const link = '[' + label + '](' + url + ')'
  return { value: value.slice(0, from) + link + value.slice(to), caret: from + link.length }
}

/** Clipboard implementations agree on PNG, including for JPEG and WebP sources. */
export async function clipboardPng(image: HTMLImageElement) {
  let source = image
  if (/^https?:/i.test(image.src) && new URL(image.src).origin !== location.origin) {
    source = new Image()
    source.crossOrigin = 'anonymous'
    source.src = image.src
  }
  await source.decode()
  const canvas = document.createElement('canvas')
  canvas.width = source.naturalWidth
  canvas.height = source.naturalHeight
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Canvas unavailable')
  context.drawImage(source, 0, 0)
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error('PNG unavailable')), 'image/png')
  })
}
