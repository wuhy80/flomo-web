import { useMemo, useState } from 'react'
import type { CSSProperties } from 'react'
import { outlineIndex, readNodeRef, readOutline } from '@flomo/core'
import type { OutlineRow } from '@flomo/core'

import { MarkdownBody, renderTokens } from './MarkdownBody.tsx'
import type { MarkdownBodyProps } from './MarkdownBody.tsx'
import { ImageLightbox, ImageZoomContext } from './ImageLightbox.tsx'
import { OutlineImages } from './OutlineImages.tsx'
import { outlinePreview, outlineLines, readFolds } from './outline-display.ts'
import type { FoldState } from './outline-display.ts'

export function rowLabel(row: OutlineRow) {
  return outlinePreview(row).label
}

export function rowStyle(depth: number): CSSProperties {
  return { '--outline-depth': depth } as CSSProperties
}

export function OutlineMarker({ row, count, folded, toggle, check, zoom }: {
  row: OutlineRow
  count: number
  folded: boolean
  toggle: () => void
  check: () => void
  zoom?: () => void
}) {
  const label = rowLabel(row)
  const number = row.lead.match(/^\d+[.)]/)?.[0]
  const mark = number ?? <span className="fl-outline-bullet" />
  return <>
    {count ? <button type="button" className="fl-outline-fold" aria-expanded={!folded}
      aria-label={`${folded ? '展开' : '折叠'}${label}`} onClick={(e) => { e.stopPropagation(); toggle() }}>
      <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="m4 6 4 4 4-4" /></svg>
    </button> : <span className="fl-outline-spacer" />}
    {(row.kind === 'list' || row.kind === 'heading') && (row.task === null || number) && (zoom
      ? <button className="fl-outline-dot" type="button" onClick={zoom} title="聚焦这一支" aria-label={`聚焦${label}`}>{mark}</button>
      : <span className="fl-outline-dot" aria-hidden="true">{mark}</span>)}
    {row.task !== null && <label className="fl-outline-check" onClick={(e) => e.stopPropagation()}>
      <input type="checkbox" checked={row.task} aria-label={label}
        title={row.task ? '标记为未完成' : '标记为完成'} onChange={check} />
    </label>}
  </>
}

export function OutlineCaption({ row, actions }: {
  row: OutlineRow
  actions?: MarkdownBodyProps
}) {
  if (row.kind === 'block') return <div className="fl-outline-block"><MarkdownBody {...actions} content={row.text} /></div>
  return <div className="fl-outline-caption" role={row.kind === 'heading' ? 'heading' : undefined}
    aria-level={row.kind === 'heading' ? row.level : undefined}>
    {renderTokens(outlinePreview(row).tokens, actions?.onTagClick, actions?.onLinkClick, actions?.onMemoOpen)}
  </div>
}

export function OutlineOrigin({ row, open }: { row: OutlineRow; open?: (id: string) => void }) {
  if (!row.tail.startsWith(' @[')) return null
  const origin = row.tail.slice(3, -1)
  return <div className="fl-outline-links fl-day-actions">
    <button type="button" title="跳转到来源日记" onClick={() => open?.(origin)}>↗ {readNodeRef(origin)?.day}</button>
  </div>
}

/** Keep source line numbers stable when a branch is collapsed in the feed. */
export function OutlineReader(props: MarkdownBodyProps & {
  folded: FoldState
  changeFolds: (folds: FoldState) => void
}) {
  const { content, folded, changeFolds } = props
  const [preview, setPreview] = useState<{ src: string; alt: string }>()
  const { rows, index, lines } = useMemo(() => {
    const { rows, before } = readOutline(content)
    return { rows, index: outlineIndex(rows), lines: outlineLines(rows, before.length) }
  }, [content])
  const folds = readFolds(rows, folded)
  const items = []
  for (let i = 0; i < rows.length; i++) {
    const at = i
    const row = rows[at]!
    const info = index[at]!
    const count = info.end - at - 1
    const closed = count > 0 && folds.has(row.id)
    const toggle = () => changeFolds(closed ? folded.filter(([j]) => j !== at) : [...folded, [at, row.text]])
    items.push(<div key={row.id} className="fl-outline-row" data-kind={row.kind} data-done={row.task === true} data-color={row.annotation?.color}
      data-root={info.depth === 0} data-level={row.level} data-branch={count > 0} style={rowStyle(info.depth)}>
      <OutlineMarker row={row} count={count} folded={closed} toggle={toggle}
        check={() => props.onTaskToggle?.(lines[at]!)} />
      <div className={row.task === null ? 'fl-outline-content' : 'fl-outline-content fl-task'}>
        <OutlineCaption row={row} actions={props} />
        <OutlineImages row={row} readImage={props.readImage} />
        <OutlineOrigin row={row} open={props.onMemoOpen} />
        {row.annotation?.note && <div className="fl-node-note">{row.annotation.note}</div>}
      </div>
      {closed && <button type="button" className="fl-outline-count" onClick={toggle}>{count} 项</button>}
    </div>)
    if (closed) i = info.end - 1
  }
  return <ImageZoomContext.Provider value={(src, alt) => setPreview({ src, alt })}>
    <div className="fl-outline-reader">{items}</div>
    {preview && <ImageLightbox {...preview} onClose={() => setPreview(undefined)} />}
  </ImageZoomContext.Provider>
}
