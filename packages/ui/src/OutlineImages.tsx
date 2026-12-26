import { useEffect, useRef, useState } from 'react'
import { flattenTokens, tokenizeInline } from '@flomo/core'
import { InlineImage } from './MarkdownBody.tsx'
import type { MarkdownBodyProps } from './MarkdownBody.tsx'

type ReadImage = MarkdownBodyProps['readImage']

/** Clipboard implementations agree on PNG, including for JPEG and WebP sources. */
async function clipboardPng(image: HTMLImageElement) {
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

function Thumbnail({ url, alt, readImage }: { url: string; alt: string; readImage?: ReadImage }) {
  const tile = useRef<HTMLDivElement>(null)
  const [message, setMessage] = useState('')
  useEffect(() => {
    if (!message) return
    const timer = setTimeout(() => setMessage(''), 4000)
    return () => clearTimeout(timer)
  }, [message])
  const copy = async () => {
    const image = tile.current?.querySelector('img')
    if (!image) { setMessage('图片暂未加载，无法复制。'); return }
    try {
      // Start the clipboard write inside the user gesture, before decoding.
      if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') throw new Error()
      const png = clipboardPng(image)
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })])
      setMessage('图片已复制')
    } catch {
      setMessage('无法直接复制，请右键或长按图片复制。')
    }
  }
  return <div ref={tile} className="fl-outline-image" onContextMenu={(e) => e.stopPropagation()}>
    <InlineImage url={url} alt={alt} readImage={readImage} />
    <button type="button" onClick={() => void copy()} onKeyDown={(e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c') { e.preventDefault(); void copy() }
    }}>复制图片</button>
    {message && <span role="status">{message}</span>}
  </div>
}

export function OutlineImages({ text, readImage }: { text: string; readImage?: ReadImage }) {
  if (!text.includes('![')) return null
  const images = flattenTokens(tokenizeInline(text)).filter((t) => t.type === 'image' && t.url)
  if (!images.length) return null
  return <div className="fl-outline-images">
    {images.map((t, i) => <Thumbnail key={t.url + ':' + i} url={t.url!} alt={t.value || '图片'} readImage={readImage} />)}
  </div>
}
