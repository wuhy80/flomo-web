/**
 * The Markdown body renderer, shared by the memo card and the AI-insight view.
 *
 * One renderer, one tokenizer: what the memo card highlights is exactly what
 * the tag index stored, and an AI insight's Markdown answer renders with the
 * same rules as the notes it came from. Tags and links here are display-only
 * unless a handler is given — the insight view passes none.
 *
 * @module @flomo/ui/MarkdownBody
 */

import type * as React from 'react'
import { Fragment, createContext, useCallback, useContext, useId, useMemo, useState } from 'react'

import { calloutHeader, headingLabel, parseBlocks, quoteParts, readNodeRef, tokenizeInline, wikiAnchor, wikiEmbed, wikiExcerpt } from '@flomo/core'
import type { InlineToken, ListItem, Memo } from '@flomo/core'

import { useVaultImage } from './useVaultImage.ts'
import { ImageZoom, useImageZoom } from './ImageLightbox.tsx'
import { ExportImage } from './export-context.ts'
import { ImageSize, ImageSizeContext } from './ImageSize.tsx'
import { definition, footnotes, type Footnote } from './footnotes.ts'
import type { ParsedPreview } from './preview-pages.ts'
import { InlineMath } from './BlockPreview.tsx'
import { headingTargets } from './markdown-anchors.ts'
import { CodeBlock } from './CodeBlock.tsx'
import { tableResults } from './table-grid.ts'

export interface MarkdownBodyProps {
  /** Keep long code samples short in the feed while leaving editor previews complete. */
  compactCode?: boolean
  sourcePositions?: boolean
  /** In-place editing uses the field for navigation and the row for hit testing. */
  editing?: boolean
  activeCell?: { row: number; column: number; input: React.ReactNode }
  /** The raw markdown-ish body. */
  content: string
  /** Navigate to a tag; omitted renders tags as inert pills. */
  onTagClick?: (tag: string) => void
  /** Navigate to a `[[link]]`; omitted renders links as inert text. */
  onLinkClick?: (target: string) => void
  /** Open the note a `@[id]` reference points to; omitted renders inert chips. */
  onMemoOpen?: (id: string) => void
  /**
   * Tick or untick the task on a source line; omitted renders boxes inert.
   * The line number is the one the block parser recorded for the item.
   */
  onTaskToggle?: (line: number) => void
  /**
   * Decrypts a media ref, so an `![alt](ref)` whose target is not a web URL
   * still shows its image; omitted renders such images as nothing.
   */
  readImage?: (ref: string) => Promise<{ bytes: Uint8Array; mime: string }>
}

interface WikiLibrary {
  memos: readonly Memo[]
  memoId?: string
  open?: (target: string) => void
}

export const WikiContext = createContext<WikiLibrary | null>(null)

function Embed({ link, library, readImage }: {
  link: InlineToken; library: WikiLibrary; readImage: MarkdownBodyProps['readImage']
}) {
  const { memos, open } = library
  const excerpt = useMemo(() => wikiExcerpt(link.value, memos), [link.value, memos])
  const label = link.alias || (link.value.startsWith('memo:') ? '引用的笔记' : link.value)
  // Do not inherit the containing editor's image sizing or expand a second level.
  return <aside className="fl-embed" aria-label={'嵌入原文 ' + label}>
    <button type="button" disabled={!open} title="打开原文" onClick={event => {
      event.stopPropagation()
      open?.(link.value)
    }}>{label} ↗</button>
    {excerpt.candidates ? <div className="fl-embed-candidates">{excerpt.candidates.map(candidate =>
      <button key={candidate.id} type="button" onClick={event => {
        event.stopPropagation()
        open?.('memo:' + candidate.id)
      }}>{candidate.content.split('\n').find(line => line.trim())?.replace(/^#+\s*/, '').slice(0, 48) || '空笔记'} ↗</button>
    )}</div> : excerpt.memo ? <WikiContext.Provider value={null}><ImageSizeContext.Provider value={undefined}>
      <MarkdownBody compactCode content={excerpt.content} readImage={readImage} onLinkClick={open} />
    </ImageSizeContext.Provider></WikiContext.Provider> : <div>{excerpt.error}</div>}
  </aside>
}

/**
 * Render a body as the memo card renders it.
 * @param props - the content and optional navigation handlers.
 * @returns the rendered nodes.
 */
export function MarkdownBody({
  content,
  editing = false,
  compactCode,
  sourcePositions,
  activeCell,
  onTagClick = editing ? undefined : () => {},
  onLinkClick = editing ? undefined : () => {},
  onMemoOpen = editing ? undefined : () => {},
  onTaskToggle,
  readImage,
  parsed, headingPrefix, listItems,
}: MarkdownBodyProps & { parsed?: ParsedPreview; headingPrefix?: string; listItems?: boolean }): React.ReactElement {
  const scope = useId()
  const library = useContext(WikiContext)
  const exporting = useContext(ExportImage)
  const origins = useMemo(() => new Map<string, HTMLButtonElement>(), [content])
  const { parts, definitions, references, lines } = useMemo(() => {
    if (parsed) return { parts: parsed.parts, definitions: undefined, references: undefined, lines: undefined }
    const lines = sourcePositions ? new Map<import('@flomo/core').Block, number>() : undefined
    const blocks = parseBlocks(content, lines)
    return !editing && content.includes('[^') && content.includes(']:')
      ? { ...footnotes(blocks, lines), lines } : { parts: blocks, definitions: undefined, references: undefined, lines }
  }, [content, editing, sourcePositions, parsed])
  const targets = !parsed && !editing && content.includes('](#') ? headingTargets<() => void>() : null
  const nodes = parts.map((block, index) => {
    const inline = (text: string): React.ReactNode[] =>
      renderTokens(tokenizeInline(text), onTagClick, onLinkClick, onMemoOpen, readImage)
    const key = `${index}-${block.type}`
    switch (block.type) {
      case 'footnote':
        return <FootnoteBlock key={key} block={block} original={parsed?.originals?.get(block)} inline={inline} />
      case 'code':
        return <CodeBlock key={key} line={lines?.get(block)} compact={compactCode} language={block.language} code={block.code} />
      case 'quote': {
        const [line = '', ...body] = block.text.split('\n')
        const alert = calloutHeader(line)
        const source = alert ? body.join('\n') : block.text
        const parts = quoteParts(source)
        const content = parts.length === 1 && parts[0]!.type === 'text' ? inline(source)
          : parts.map(part => {
            const start = part.line + Number(!!alert)
            return part.type === 'code' ?
              <div key={start} data-quote-line={start} data-quote-depth={1 + part.depth}>
                <CodeBlock compact={compactCode} language={part.language} code={part.code} />
              </div> : <span key={start} data-quote-line={start}>{inline(part.text)}</span>
          })
        if (!alert) return <blockquote key={key} className="fl-quote" data-source-line={lines?.get(block)}>{content}</blockquote>
        return <Callout key={key + line} sourceLine={lines?.get(block)} kind={alert.kind} collapsed={alert.collapsed}
          title={alert.title && inline(alert.title)}>{body.length ? content : null}</Callout>
      }
      case 'heading': {
        const title = headingLabel(block.text)
        let heading: HTMLElement | null = null
        targets?.add(title, () => {
          if (!heading) return
          heading.tabIndex = -1
          heading.focus({ preventScroll: true })
          heading.scrollIntoView({ block: 'center' })
        })
        const Tag = `h${block.level}` as 'h1'
        return (
          <Tag key={key} id={headingPrefix && headingPrefix + index} ref={targets ? el => { heading = el } : undefined} className="fl-md-h" data-source-line={lines?.get(block)} data-heading={title} data-level={block.level}>
            {inline(block.text)}
          </Tag>
        )
      }
      case 'hr':
        return <hr key={key} className="fl-md-hr" />
      case 'list':
        if (listItems) return renderItems(block.items, inline, onTaskToggle)
        return renderList(
          { ordered: block.ordered, items: block.items },
          inline,
          onTaskToggle,
          key, sourcePositions,
        )
      case 'gallery':
        return <div key={key} className="fl-gallery" role="group" aria-label={'画廊，共 ' + block.images.length + ' 张图片'}
          style={{ gridTemplateColumns: 'repeat(' + block.columns + ', minmax(0, 1fr))', gap: block.gap }}>
          {block.images.map((image, i) => <InlineImage key={i} url={image.url} alt={image.value} width={image.width} readImage={readImage} />)}
        </div>
      case 'table': {
        const results = tableResults(block.head, block.rows)
        const renderCell = (row: number, column: number, text: string) =>
          activeCell?.row === row && activeCell.column === column ? activeCell.input : inline(text)
        const align = (column: number): React.CSSProperties | undefined =>
          block.align[column]
            ? { textAlign: block.align[column] as React.CSSProperties['textAlign'] }
            : undefined
        return (
          <table key={key} data-source-line={lines?.get(block)} className="fl-md-table" title={editing ? '点击打开表格，Shift + 点击直接编辑单元格' : undefined}>
            <thead>
              <tr>
                {block.head.map((cell, column) => (
                  <th key={column} style={align(column)}>
                    {renderCell(0, column, cell)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {results.map((row, rowIndex) => (
                <tr key={rowIndex}>
                  {block.head.map((_, column) => (
                    <td key={column} style={align(column)}>
                      {renderCell(rowIndex + 1, column, row[column] ?? '')}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        )
      }
      default: {
        // Active or duplicate definitions keep their source label. Only the
        // label itself is literal, other citations in the body still work.
        const marker = (editing || definitions || parsed?.notes) && block.text.includes(']:')
          ? definition.exec(block.text.split('\n', 1)[0]!) : null
        if (!marker && (block.text.includes(' ^') || block.text.includes('\t^') ||
          (library && !exporting && block.text.includes('![[')))) {
          const first = lines?.get(block)
          const rows = block.text.split('\n').map(line => ({
            line,
            link: library && !exporting ? wikiEmbed(line) : undefined,
            anchor: /^(?: {4}|\t)/.test(line) ? undefined : wikiAnchor(line),
          }))
          if (rows.some(r => r.link || r.anchor)) {
            return <div key={key} className="fl-para">{rows.map(({ line, link, anchor }, i) => <Fragment key={i}>
              {i > 0 && '\n'}
              {link && library ? <Embed link={link} library={library} readImage={readImage} />
                : <span data-heading={anchor ? '^' + anchor.id : undefined}
                  data-source-line={first === undefined ? undefined : first + i}>{inline(anchor?.text ?? line)}</span>}
            </Fragment>)}</div>
          }
        }
        const prefix = marker ? marker[0].slice(0, marker[0].indexOf(']:') + 2) : ''
        return (
          <p key={key} className="fl-para" data-source-line={lines?.get(block)}>
            {prefix}{inline(block.text.slice(prefix.length))}
          </p>
        )
      }
    }
  })
  const body = targets ? <HeadingContext.Provider value={targets}>{nodes}</HeadingContext.Provider> : nodes
  // In-place table cells own their click, including image cells.
  return (
    <ImageZoom disabled={editing && parts.some(part => part.type === 'table')}>
      {definitions?.size ? <FootnoteContext.Provider value={{ scope, definitions, origins, references }}>
        {body}
      </FootnoteContext.Provider> : body}
    </ImageZoom>
  )
}

export const HeadingContext = createContext<ReturnType<typeof headingTargets<() => void>> | null>(null)

function HeadingLink({ fragment, children }: { fragment: string; children: React.ReactNode }) {
  const target = useContext(HeadingContext)?.find(fragment)
  if (!target) return <span title={fragment}>{children}</span>
  return <button type="button" className="fl-md-a" title={fragment}
    onClick={event => { event.stopPropagation(); target() }}>{children}</button>
}

export const FootnoteContext = createContext<{
  scope: string
  definitions: Map<string, Footnote>
  owners?: Map<string, Footnote>
  references?: Set<string>
  origins: Map<string, HTMLButtonElement>
} | null>(null)

function FootnoteBlock({ block, original, inline }: {
  block: Footnote; original?: string; inline: (text: string) => React.ReactNode
}) {
  const context = useContext(FootnoteContext)!
  const { scope, definitions, owners, references, origins } = context
  // A duplicate definition in another cached page is still visible prose.
  if (original && owners && owners.get(block.label) !== block) {
    const marker = original.indexOf(']:') + 2
    return <p className="fl-para">{original.slice(0, marker)}{inline(original.slice(marker))}</p>
  }
  const { number } = definitions.get(block.label)!
  const id = scope + '-' + number
  return <div className="fl-footnote" id={id} tabIndex={-1} role="note" aria-label={'脚注 ' + number}>
    <span className="fl-fn-number">{number}.</span>
    <span>{inline(block.text)}{references?.has(block.label) &&
      <button className="fl-fn-link" type="button" aria-label={'返回脚注 ' + number + ' 的引用'}
        onClick={event => {
          event.stopPropagation()
          const origin = origins.get(block.label)
          const target = origin?.isConnected && origin.dataset.fn === id ? origin :
            event.currentTarget.ownerDocument.querySelector<HTMLElement>('[data-fn="' + id + '"]')
          target?.focus({ preventScroll: true })
          target?.scrollIntoView({ block: 'center' })
        }}>↩</button>}</span>
  </div>
}

export const LiveNotes = createContext<{
  notes: Map<string, { start: number; text: string }>
  jump: (position: number) => void
} | null>(null)

function FootnoteReference({ label }: { label: string }) {
  const context = useContext(FootnoteContext)
  const live = useContext(LiveNotes)
  const target = live?.notes.get(label)
  if (live && target) return <sup><button type="button" className="fl-fn-link"
    title={target.text} aria-label={'编辑脚注 ' + label} data-fn-source={'[^' + label + ']'}
    onClick={event => { event.stopPropagation(); live.jump(target.start) }}>{label}</button></sup>
  const note = context?.definitions.get(label)
  if (!note || !context) return <>{'[^' + label + ']'}</>
  const id = context.scope + '-' + note.number
  return <sup><button type="button" className="fl-fn-link" data-fn={id} data-fn-source={'[^' + label + ']'} aria-controls={id}
    aria-label={'查看脚注 ' + note.number} title={note.text} onClick={event => {
      event.stopPropagation()
      context.origins.set(label, event.currentTarget)
      const target = event.currentTarget.ownerDocument.getElementById(id)
      target?.focus({ preventScroll: true })
      target?.scrollIntoView({ block: 'center' })
    }}>{note.number}</button></sup>
}

const alertNames: Record<string, string> = {
  NOTE: '备注', TIP: '提示', IMPORTANT: '重要', WARNING: '注意', CAUTION: '警告', SUCCESS: '完成', QUESTION: '问题',
}

function Callout({ kind, collapsed, title, children, sourceLine }: {
  sourceLine?: number
  kind: string; collapsed: boolean; title: React.ReactNode; children: React.ReactNode
}) {
  const exporting = useContext(ExportImage)
  const [open, setOpen] = useState(!collapsed || !!exporting)
  const name = alertNames[kind]
  return <blockquote className="fl-quote" data-source-line={sourceLine} data-alert={kind}>
    <div className="fl-alert-head">
      <span className="fl-alert-name">{title || <span data-default-title>{name}</span>}</span>
      {children && <button type="button" aria-expanded={open} aria-label={(open ? '折叠' : '展开') + name + '块'}
        onClick={e => { e.stopPropagation(); setOpen(!open) }}>
        <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
          <path d="M3 6l5 5 5-5"/>
        </svg>
      </button>}
    </div>
    {open && children && <>{'\n'}{children}</>}
  </blockquote>
}

/**
 * An interactive `#tag` or `[[link]]` inside a memo body.
 *
 * Factored out so the click-versus-keyboard contract is written once rather than
 * three times, and so both markers stop propagation identically — the body will
 * eventually gain its own click target, and a tag click must never be read as a
 * click on the body.
 * @param props - the marker kind, its text, and what activating it does.
 * @returns the marker element.
 */
function InlineMark({
  kind,
  alias,
  value,
  onActivate,
}: {
  kind: 'tag' | 'link'
  alias?: string
  value: string
  onActivate?: () => void
}): React.ReactElement {
  const activate = useCallback(
    (event: React.MouseEvent | React.KeyboardEvent) => {
      if ('key' in event) {
        if (event.key !== 'Enter' && event.key !== ' ') return
        event.preventDefault()
      }
      event.stopPropagation()
      onActivate?.()
    },
    [onActivate],
  )

  return (
    <span
      className={kind === 'tag' ? 'fl-memo-tag' : 'fl-memo-link'}
      title={alias ? value : undefined}
      data-wiki={kind === 'link' ? value : undefined}
      role={onActivate ? 'button' : undefined}
      tabIndex={onActivate ? 0 : undefined}
      onClick={onActivate ? activate : undefined}
      onKeyDown={onActivate ? activate : undefined}
    >
      {kind === 'tag' ? `#${value}` : alias ?? `[[${value}]]`}
    </span>
  )
}

/**
 * The URL a Markdown link or image may actually point at.
 *
 * The renderer builds real elements rather than HTML strings, so there is no
 * injection path — but `javascript:` in a hand-typed document would still be a
 * self-inflicted hole, so anything that is not http(s) renders as plain text.
 * @param url - the URL from the document.
 * @returns the URL when it is a web address, else null.
 */
function safeUrl(url: string | undefined): string | null {
  if (url === undefined || !/^https?:\/\//i.test(url)) return null
  return url
}

/**
 * Render a run of prose with its tags, links and Markdown marks interactive.
 * @param tokens - the token stream to render.
 * @param onTagClick - tag navigation.
 * @param onLinkClick - link navigation.
 * @param readImage - decrypts media refs for inline images, when available.
 * @returns the nodes.
 */
export function renderTokens(
  tokens: readonly InlineToken[],
  onTagClick?: (tag: string) => void,
  onLinkClick?: (target: string) => void,
  onMemoOpen?: (id: string) => void,
  readImage?: (ref: string) => Promise<{ bytes: Uint8Array; mime: string }>,
): React.ReactNode[] {
  return tokens.map((token, index) => {
    const key = `${index}-${token.type}`
    switch (token.type) {
      case 'math':
        return <InlineMath key={key + token.value} code={token.value} />
      case 'footnote':
        return <FootnoteReference key={key} label={token.value} />
      case 'tag':
        return <InlineMark key={key} kind="tag" value={token.value} onActivate={onTagClick && (() => onTagClick(token.value))} />
      case 'link':
        return <InlineMark key={key} kind="link" value={token.value} alias={token.alias} onActivate={onLinkClick && (() => onLinkClick(token.value))} />
      case 'memoref':
        if (!onMemoOpen) return <span key={key} className="fl-memo-ref">{readNodeRef(token.value)?.day ?? 'MEMO'}&gt;</span>
        return (
          <button
            key={key}
            type="button"
            className="fl-memo-ref"
              title={readNodeRef(token.value) ? '查看日记原条目' : '查看关联的 MEMO'}
            onClick={() => onMemoOpen(token.value)}
          >
              {readNodeRef(token.value)?.day ?? 'MEMO'}&gt;
          </button>
        )
      case 'sup':
        return <sup key={key}>{containerContent(token, onTagClick, onLinkClick, onMemoOpen, readImage)}</sup>
      case 'sub':
        return <sub key={key}>{containerContent(token, onTagClick, onLinkClick, onMemoOpen, readImage)}</sub>
      case 'strong':
        return <strong key={key}>{containerContent(token, onTagClick, onLinkClick, onMemoOpen, readImage)}</strong>
      case 'em':
        return <em key={key}>{containerContent(token, onTagClick, onLinkClick, onMemoOpen, readImage)}</em>
      case 'strike':
        return <del key={key}>{containerContent(token, onTagClick, onLinkClick, onMemoOpen, readImage)}</del>
      case 'underline':
        return <u key={key} className="fl-md-u">{containerContent(token, onTagClick, onLinkClick, onMemoOpen, readImage)}</u>
      case 'mark':
        return <mark key={key} className="fl-md-mark">{containerContent(token, onTagClick, onLinkClick, onMemoOpen, readImage)}</mark>
      case 'code':
        return <code key={key}>{token.value}</code>
      case 'url':
        if (!onLinkClick) return <span key={key} className="fl-md-a">{token.value}</span>
        return (
          <a key={key} className="fl-md-a" href={token.value} target="_blank" rel="noopener noreferrer">
            {token.value}
          </a>
        )
      case 'mdlink': {
        if (token.url?.startsWith('#')) return <HeadingLink key={key} fragment={token.url}>
          {containerContent(token)}
        </HeadingLink>
        const href = safeUrl(token.url)
        if (href === null) {
          return <span key={key}>{containerContent(token, onTagClick, onLinkClick, onMemoOpen, readImage)}</span>
        }
        if (!onLinkClick) return <span key={key} className="fl-md-a">{containerContent(token)}</span>
        return (
          <a key={key} className="fl-md-a" href={href} target="_blank" rel="noopener noreferrer">
            {containerContent(token, onTagClick, onLinkClick, onMemoOpen, readImage)}
          </a>
        )
      }
      case 'image':
        return <InlineImage key={key} url={token.url} alt={token.value} readImage={readImage} width={token.width} />
      default:
        return <span key={key}>{token.value}</span>
    }
  })
}

/**
 * A container mark's content: its inner tokens when nesting is present, the
 * literal text otherwise — never an extra wrapper element, so `**粗**` renders
 * as `<strong>粗</strong>` exactly as it always did.
 * @param token - the container token.
 * @param onTagClick - tag navigation.
 * @param onLinkClick - link navigation.
 * @returns the content nodes.
 */
function containerContent(
  token: InlineToken,
  onTagClick?: (tag: string) => void,
  onLinkClick?: (target: string) => void,
  onMemoOpen?: (id: string) => void,
  readImage?: (ref: string) => Promise<{ bytes: Uint8Array; mime: string }>,
): React.ReactNode {
  if (token.children === undefined) return token.value
  return renderTokens(token.children, onTagClick, onLinkClick, onMemoOpen, readImage)
}

/**
 * An inline `![alt](ref)` whose target is a vault media ref, decrypted on
 * demand — the body counterpart of the memo card's attached-image tiles. The
 * bytes arrive through the session; the object URL dies with the element.
 * @param props - the media ref, its alt text, and the decrypting loader.
 * @returns the image element, a placeholder while loading, a note on failure.
 */
function MediaImage({
  mediaRef,
  alt,
  readImage,
}: {
  mediaRef: string
  alt: string
  readImage: (ref: string) => Promise<{ bytes: Uint8Array; mime: string }>
}): React.ReactElement {
  const { src, failure, placeholder } = useVaultImage(mediaRef, readImage)
  if (failure !== null) {
    return (
      <span className="fl-md-img fl-media-failed" title={failure}>
        {failure}
      </span>
    )
  }
  if (src === null) return <span ref={placeholder} className="fl-md-img fl-media-loading" aria-label={alt} />
  return <ZoomableImage src={src} alt={alt} />
}

/** Use the same URL checks, decryption and object URL lifecycle in both editors. */
export function InlineImage({ url, alt, width, readImage }: {
  url?: string; alt: string; width?: number; readImage?: MarkdownBodyProps['readImage']
}) {
  const Picture = useContext(ExportImage)
  if (Picture && url) return <ImageSize width={width} alt={alt} url={url}>
    <Picture key={url} url={url} alt={alt} readImage={readImage} />
  </ImageSize>
  const href = safeUrl(url)
  if (!url || (!href && !readImage)) return null
  return <ImageSize width={width} alt={alt} url={url}>
    {href ? <ZoomableImage src={href} alt={alt} /> : <MediaImage key={url} mediaRef={url} alt={alt} readImage={readImage!} />}
  </ImageSize>
}

/**
 * One image in the body, clickable for a full-screen look.
 *
 * The gallery setup dialog and in-place table editor retain their own clicks.
 * @param props - the resolved source and its alt text.
 * @returns the image element.
 */
export function ZoomableImage({ src, alt, className = 'fl-md-img' }: { src: string; alt: string; className?: string }): React.ReactElement {
  const zoom = useImageZoom()
  return (
    <img
      className={zoom === null ? className : className + ' fl-zoomable'}
      src={src}
      alt={alt}
      loading="lazy"
      {...(zoom === null
        ? {}
        : {
            role: 'button',
            tabIndex: 0,
            'aria-label': alt ? '查看图片 ' + alt : '查看图片',
            'aria-haspopup': 'dialog' as const,
            onKeyDown: (event: React.KeyboardEvent<HTMLImageElement>) => {
              if (event.key !== 'Enter' && event.key !== ' ') return
              event.preventDefault()
              event.stopPropagation()
              zoom(event.currentTarget)
            },
            onClick: (event: React.MouseEvent<HTMLImageElement>) => {
              // Viewing an image should never open the card editor.
              event.stopPropagation()
              zoom(event.currentTarget)
            },
          })}
    />
  )
}

/**
 * One list item's content: a box glyph ahead of the text when it is a task,
 * and any sub-list indented beneath it.
 * @param props - the item and the navigations.
 * @returns the item's nodes.
 */
function renderListItem(
  item: ListItem,
  inline: (text: string) => React.ReactNode,
  onTaskToggle?: (line: number) => void,
  sourcePositions?: boolean,
): React.ReactNode {
  let label: React.ReactNode
  if (item.task === null) {
    label = inline(item.text)
  } else {
    // A box with a line to rewrite is a real control — clicking it flips the
    // `[ ]`/`[x]` the parser recorded; without one it stays a glyph.
    const box =
      onTaskToggle !== undefined ? (
        <button
          type="button"
          className="fl-task-box"
          role="checkbox"
          aria-checked={item.task}
          aria-label={item.task ? '标记为未完成' : '标记为已完成'}
          title={item.task ? '标记为未完成' : '标记为已完成'}
          onClick={(event) => {
            event.stopPropagation()
            onTaskToggle(item.line)
          }}
        >
          {item.task ? '☑' : '☐'}
        </button>
      ) : (
        <span className="fl-task-box" aria-hidden="true">
          {item.task ? '☑' : '☐'}
        </span>
      )
    label = (
      <span className="fl-task">
        {box}
        <span className={item.task ? 'fl-task-text fl-task-done' : 'fl-task-text'}>
          {inline(item.text)}
        </span>
      </span>
    )
  }
  if (item.children === undefined) return label
  return (
    <>
      {label}
      {renderList(
        item.children,
        inline,
        onTaskToggle,
        undefined, sourcePositions,
      )}
    </>
  )
}

/**
 * A list at any nesting depth.
 * @param props - the items, their flavour, and the navigations.
 * @returns the list element.
 */
function renderList(
  group: { ordered: boolean; items: readonly ListItem[] },
  inline: (text: string) => React.ReactNode,
  onTaskToggle?: (line: number) => void,
  key?: string,
  sourcePositions?: boolean,
): React.ReactNode {
  const Tag = group.ordered ? 'ol' : 'ul'
  return (
    <Tag key={key} className="fl-md-list">
      {renderItems(group.items, inline, onTaskToggle, sourcePositions)}
    </Tag>
  )
}

function renderItems(items: readonly ListItem[], inline: (text: string) => React.ReactNode,
  onTaskToggle?: (line: number) => void, sourcePositions?: boolean) {
  return items.map((item, index) => (
    <li key={index} data-source-line={sourcePositions ? item.line : undefined}>
      {renderListItem(item, inline, onTaskToggle, sourcePositions)}
    </li>
  ))
}

/**
 * A single memo card.
 * @param props - the memo plus its mutation and navigation callbacks.
 * @returns the card element.
 */
