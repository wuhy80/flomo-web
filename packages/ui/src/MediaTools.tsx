import { useState } from 'react'
import type { RefObject } from 'react'
import { deferredView } from './deferredView.tsx'
import type { MarkdownBodyProps } from './MarkdownBody.tsx'

const MediaDialog = deferredView(() => import('./MediaDialog.tsx'), module => module.MediaDialog, '编辑工具')

export interface MediaProps {
  field: RefObject<HTMLTextAreaElement>
  value: string
  readImage: MarkdownBodyProps['readImage']
  commit: (text: string, caret: number, end?: number) => void
}

export type MediaTarget = { kind: 'images' | 'code'; value: string; from: number; to: number; source: HTMLTextAreaElement }

/** Parse on demand and keep the selection made before the dialog loaded. */
export function MediaTools(props: MediaProps) {
  const [target, setTarget] = useState<MediaTarget>()
  const open = (kind: MediaTarget['kind']) => {
    const el = props.field.current
    if (!el || el.value !== props.value) return
    setTarget({ kind, value: props.value, from: el.selectionStart, to: el.selectionEnd, source: el })
  }
  return <>
    {props.value.includes('![') && /!\[(?!\[)/.test(props.value) &&
      <button type="button" title="批量调整图片宽度、压缩或替换" aria-label="批量处理图片"
        aria-haspopup="dialog" onMouseDown={e => e.preventDefault()} onClick={() => open('images')}>图片</button>}
    {(props.value.includes('```') || props.value.includes('~~~')) && /^ {0,3}(?:`{3,}|~{3,})/m.test(props.value) &&
      <button type="button" title="编辑代码和语言" aria-label="编辑代码块"
        aria-haspopup="dialog" onMouseDown={e => e.preventDefault()} onClick={() => open('code')}>代码块</button>}
    {target && <MediaDialog {...props} target={target} close={() => setTarget(undefined)} />}
  </>
}
