import { memo, useCallback, useId, useLayoutEffect, useMemo, useRef } from 'react'
import type { LiveRow } from './markdown-live.ts'
import { FootnoteContext, HeadingContext, MarkdownBody, type MarkdownBodyProps } from './MarkdownBody.tsx'
import { ImageSizeContext, type Resize } from './ImageSize.tsx'
import { previewDocument, type ParsedPreview } from './preview-pages.ts'
import { headingTargets } from './markdown-anchors.ts'
import { useRowActions } from './useRowActions.ts'

type Body = Omit<MarkdownBodyProps, 'onTaskToggle'>
type Props = Body & { rows: readonly LiveRow[]; onTaskToggle: (line: number) => void; resize: Resize }

// No extra DOM wrappers: adjacent paragraphs keep their spacing, and all
// images still belong to the same lightbox and resize coordinate system.
const Page = memo(function Page({ index, check, ...props }: Body & {
  index: number; check: (index: number, line: number) => void
  parsed: ParsedPreview; listItems: boolean; headingPrefix: string
}) {
  return <MarkdownBody {...props} onTaskToggle={line => check(index, line)} />
})

export function MarkdownPreview({ rows, content, onTaskToggle, resize, ...actions }: Props) {
  const scope = useId()
  const prior = useRef<ReturnType<typeof previewDocument>>()
  const current = useMemo(() => previewDocument(content, rows, prior.current), [content, rows])
  useLayoutEffect(() => { prior.current = current }, [current])
  const { pages, headings, notes } = current
  const targets = useMemo(() => {
    const targets = headingTargets<() => void>()
    for (const { title, id } of headings) targets.add(title, () => {
      const heading = document.getElementById(scope + '-h-' + id)
      if (!heading) return
      heading.tabIndex = -1
      heading.focus({ preventScroll: true })
      heading.scrollIntoView({ block: 'center' })
    })
    return targets
  }, [scope, headings])
  const origins = useMemo(() => new Map<string, HTMLButtonElement>(), [])
  useLayoutEffect(() => {
    for (const [label, el] of origins) if (!el.isConnected || !notes.definitions.has(label)) origins.delete(label)
  }, [current, notes, origins])
  const citations = useMemo(() => ({ scope, origins, ...notes }), [scope, origins, notes])
  // Inserting a line can move every task below it without changing the text
  // of those pages. Resolve offsets against the last committed document.
  const model = useRowActions({ pages, onTaskToggle, resize })
  const check = useCallback((index: number, line: number) => {
    const page = model.current.pages[index]
    if (page) model.current.onTaskToggle(page.firstLine + line)
  }, [model])
  const applySize = useCallback<Resize>((...args) => model.current.resize(...args), [model])
  const render = (index: number) => {
    const page = pages[index]!
    return <Page key={index} {...actions} content={page.content} index={index} check={check}
      parsed={page.parsed} headingPrefix={scope + '-h-' + index + '-'} listItems={!!page.list} />
  }
  const body = []
  for (let i = 0; i < pages.length; i++) {
    const Tag = pages[i]!.list
    if (!Tag) body.push(render(i))
    else {
      const start = i
      const chunks = [render(i)]
      while (pages[i + 1]?.continuation) chunks.push(render(++i))
      body.push(<Tag key={start} className="fl-md-list">{chunks}</Tag>)
    }
  }
  return <ImageSizeContext.Provider value={applySize}>
    <HeadingContext.Provider value={targets}>
      <FootnoteContext.Provider value={citations}>{body}</FootnoteContext.Provider>
    </HeadingContext.Provider>
  </ImageSizeContext.Provider>
}
