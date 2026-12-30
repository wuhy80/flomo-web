import { useRef, useState } from 'react'
import type { MarkdownBodyProps } from './MarkdownBody.tsx'

/** Take a snapshot before opening the dialog. Only the deliberately selected
 * Markdown is rendered. Never transfer a parent memo's attachments or date. */
export function ShareFragment({ content, label, readImage, compact }: {
  content: string; label: string; readImage?: MarkdownBodyProps['readImage']; compact?: boolean
}) {
  const trigger = useRef<HTMLButtonElement>(null)
  const [viewer, setViewer] = useState<typeof import('./MemoExport.tsx')>()
  const [snapshot, setSnapshot] = useState<{ content: string; createdAt: string; updatedAt: string }>()
  const [failed, setFailed] = useState(false)
  const open = async () => {
    setFailed(false)
    setSnapshot({ content, createdAt: '', updatedAt: '' })
    try { setViewer(await import('./MemoExport.tsx')) }
    catch { setSnapshot(undefined); setFailed(true) }
  }
  return <>
    <button ref={trigger} type="button" title={label} aria-label={label}
      disabled={!content.trim() || !!snapshot && !viewer} onClick={() => void open()}>
      {compact ? <svg width="17" height="17" viewBox="0 0 20 20" stroke="currentColor" fill="none"
        aria-hidden="true" strokeWidth="1.5" strokeLinejoin="round">
        <rect x="2" y="3" width="16" height="14" rx="2.5"/><circle cx="7" cy="8" r="1.6"/>
        <path d="m3 15 4-4 3 3 4-5 4 5"/>
      </svg> : label}
    </button>
    {failed && <span role="alert">加载失败，请重试</span>}
    {viewer && snapshot && <viewer.MemoExport memo={snapshot} type="png" outline={false} fragment readImage={readImage}
      close={() => { setSnapshot(undefined); trigger.current?.focus({ preventScroll: true }) }} />}
  </>
}
