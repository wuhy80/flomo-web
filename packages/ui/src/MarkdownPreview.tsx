import { memo, useCallback, useMemo } from 'react'
import type { LiveRow } from './markdown-live.ts'
import { MarkdownBody, type MarkdownBodyProps } from './MarkdownBody.tsx'
import { ImageSizeContext, type Resize } from './ImageSize.tsx'
import { previewPages } from './preview-pages.ts'
import { useRowActions } from './useRowActions.ts'

type Body = Omit<MarkdownBodyProps, 'onTaskToggle'>
type Props = Body & { rows: readonly LiveRow[]; onTaskToggle: (line: number) => void; resize: Resize }

// No extra DOM wrappers: adjacent paragraphs keep their spacing, and all
// images still belong to the same lightbox and resize coordinate system.
const Page = memo(function Page({ index, check, ...props }: Body & {
  index: number; check: (index: number, line: number) => void
}) {
  return <MarkdownBody {...props} onTaskToggle={line => check(index, line)} />
})

export function MarkdownPreview({ rows, content, onTaskToggle, resize, ...actions }: Props) {
  const pages = useMemo(() => previewPages(content, rows), [content, rows])
  // Inserting a line can move every task below it without changing the text
  // of those pages. Resolve offsets against the last committed document.
  const model = useRowActions({ pages, onTaskToggle, resize })
  const check = useCallback((index: number, line: number) => {
    const page = model.current.pages[index]
    if (page) model.current.onTaskToggle(page.firstLine + line)
  }, [model])
  const applySize = useCallback<Resize>((...args) => model.current.resize(...args), [model])
  return <ImageSizeContext.Provider value={applySize}>
    {pages.map((page, index) => <Page key={index} {...actions} content={page.content} index={index} check={check} />)}
  </ImageSizeContext.Provider>
}
