/**
 * The memo feed.
 *
 * Pinned memos float to the head of the whole result set. Only the current
 * page mounts cards, image readers and inline editors.
 *
 * @module @flomo/ui/Feed
 */

import type * as React from 'react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import type { Memo, MemoSearch } from '@flomo/core'
import { SearchMatches } from './FeedSearch.tsx'

import { MemoItem } from './MemoItem.tsx'
import { noteTitle } from './note-tabs.ts'
import type { MemoItemProps } from './MemoItem.tsx'
import { MIN_PAGE_SIZE, orderFeed, PAGE_SIZES, pageBounds, pageDates } from './feed-pages.ts'

interface Paging {
  page: number
  size: number
  status?: string
  change: (page: number, size: number, replace?: boolean) => void
}

export interface FeedProps {
  heading?: string
  inSplit?: string
  readOnly?: boolean
  search?: MemoSearch
  searchInput?: React.RefObject<HTMLInputElement>

  recyclable?: boolean
  paging?: Paging
  drafts?: MemoItemProps['drafts']
  resumeMemoId?: MemoItemProps['resumeMemoId']
  reopenTab?: MemoItemProps['reopenTab']
  onTabEdit?: MemoItemProps['onTabEdit']
  recentMemos?: MemoItemProps['recentMemos']
  knownTags?: MemoItemProps['knownTags']
  /** Memos to render, in the order the session returned them. */
  memos: readonly Memo[]
  /** Shown when the list is empty. */
  emptyText?: string
  onEdit: MemoItemProps['onEdit']
  onRemove: MemoItemProps['onRemove']
  onPin: MemoItemProps['onPin']
  onTagClick: MemoItemProps['onTagClick']
  onLinkClick: MemoItemProps['onLinkClick']
  onOpen: MemoItemProps['onOpen']
  /** The memos are on their detail page, laid out for reading. */
  reading?: MemoItemProps['reading']
  /** Start composing an annotation referencing the memo. */
  onAnnotate: MemoItemProps['onAnnotate']
  /** Fetches and decrypts one attached image; absent renders attachments inert. */
  readImage?: MemoItemProps['readImage']
  /** Uploads an image pasted or picked inside the editor. */
  onAddImage?: MemoItemProps['onAddImage']
}

function PageBar({ paging, total, dates, bottom = false }: {
  paging: Paging
  total: number
  dates: readonly string[]
  bottom?: boolean
}): React.ReactElement {
  const { size, change } = paging
  const { start, end, page, count } = pageBounds(total, paging.page, size)
  return (
    <nav className="fl-pagination" aria-label={bottom ? '笔记分页（底部）' : '笔记分页（顶部）'}>
      <span className="fl-page-range" aria-live={bottom ? 'off' : 'polite'}>
        {count > 1 && `${start + 1}–${end} / `}共 {total} 条
        {!bottom && paging.status && <span>{paging.status}</span>}
      </span>
      <div className="fl-page-controls">
        <select aria-label="每页条数" value={size} onChange={(event) => {
          const next = Number(event.target.value)
          change(Math.floor(start / next) + 1, next)
        }}>
          {PAGE_SIZES.map((n) => <option key={n} value={n}>{n} 条/页</option>)}
        </select>
        {count > 1 && (
          <>
            <button type="button" aria-label="上一页" title="上一页" disabled={page === 1} onClick={() => change(page - 1, size)}>
              <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="m10 3-5 5 5 5" /></svg>
            </button>
            <label className="fl-page-jump" title="按页码或日期跳转">
              <span aria-hidden="true">{page} / {count} 页 ▾</span>
              <select aria-label="跳转页码" value={page} onChange={(event) => change(Number(event.target.value), size)}>
                {dates.map((date, i) => <option key={i} value={i + 1}>第 {i + 1} 页 · {date}</option>)}
              </select>
            </label>
            <button type="button" aria-label="下一页" title="下一页" disabled={page === count} onClick={() => change(page + 1, size)}>
              <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="m6 3 5 5-5 5" /></svg>
            </button>
          </>
        )}
      </div>
    </nav>
  )
}

/**
 * The scrolling list of memos.
 * @param props - memos plus the mutation and navigation callbacks.
 * @returns the feed element.
 */
export function Feed({
  readOnly,
  recyclable,
  paging,
  drafts,
  resumeMemoId,
  reopenTab,
  onTabEdit,
  recentMemos,
  knownTags,
  memos,
  heading,
  inSplit,
  search,
  searchInput,
  emptyText = '还没有记录，写下第一条吧。',
  onEdit,
  onRemove,
  onPin,
  onTagClick,
  onLinkClick,
  onOpen,
  reading,
  onAnnotate,
  readImage,
  onAddImage,
}: FeedProps): React.ReactElement {
  const top = useRef<HTMLDivElement>(null)
  // Saving can remove the search term or tag that put this note in the
  // current list. Hold its place only until the writer exits or navigates.
  const [editing, setEditing] = useState<Array<{
    id: string; index: number; search: typeof search; page?: number; hash: string
  }>>([])
  const hash = typeof location === 'undefined' ? '' : location.hash
  const matching = useMemo(() => orderFeed(memos), [memos])
  const ordered = useMemo(() => {
    let result = matching
    for (const item of editing) {
      if (item.search !== search || item.page !== paging?.page || item.hash !== hash ||
          result.some(memo => memo.id === item.id)) continue
      const current = recentMemos?.find(memo => memo.id === item.id)
      if (current) {
        if (result === matching) result = [...matching]
        result.splice(item.index, 0, current)
      }
    }
    return result
  }, [matching, editing, search, paging?.page, hash, recentMemos])
  const onEditing = useCallback((id: string, open: boolean) => {
    setEditing(items => {
      const next = items.filter(item => item.id !== id)
      if (open) next.push({ id, index: ordered.findIndex(memo => memo.id === id), search, page: paging?.page, hash })
      return next
    })
  }, [ordered, search, paging?.page, hash])
  const size = paging?.size ?? (ordered.length || 1)
  const { page, count, start, end } = pageBounds(ordered.length, paging?.page ?? 1, size)
  const dates = useMemo(() => count > 1 ? pageDates(ordered, size) : [], [ordered, size, count])
  useEffect(() => {
    // A deletion or a stale bookmark can leave the requested page past the end.
    if (!readOnly && paging && paging.page !== page) paging.change(page, paging.size, true)
  }, [paging, page, readOnly])

  const firstId = ordered[start]?.id
  useEffect(() => {
    if (!heading || !top.current) return
    const matches = Array.from(top.current.querySelectorAll<HTMLElement>('[data-heading]'))
      .filter(node => !node.closest('.fl-embed') && node.dataset.heading?.toLocaleLowerCase() === heading.toLocaleLowerCase())
    matches.forEach(node => node.classList.add('fl-heading-target'))
    const frame = requestAnimationFrame(() => matches[0]?.scrollIntoView({ block: 'center' }))
    return () => {
      cancelAnimationFrame(frame)
      matches.forEach(node => node.classList.remove('fl-heading-target'))
    }
  }, [heading, firstId, page])

  if (ordered.length === 0) {
    return <div className="fl-empty">{emptyText}</div>
  }

  const controls = paging && ordered.length > MIN_PAGE_SIZE ? {
    ...paging,
    change(next: number, size: number) {
      paging.change(next, size)
      requestAnimationFrame(() => {
        const node = top.current
        if (node && node.getBoundingClientRect().top < 0) {
          node.scrollIntoView({ block: 'start' })
          node.focus({ preventScroll: true })
        }
      })
    },
  } : null
  return (
    <div ref={top} className="fl-feed" tabIndex={-1}>
      {controls && <PageBar paging={controls} total={ordered.length} dates={dates} />}
      {search && <SearchMatches terms={search.terms} input={searchInput} total={memos.length} paged={!!controls} />}
      {ordered.slice(start, end).map((memo) => memo.id === inSplit ? (
        <button key={memo.id} type="button" className="fl-link-row" onClick={() => onOpen(memo.id)}>
          <span className="fl-tag-name">{noteTitle(memo)}</span><span className="fl-nav-count">已在分栏打开</span>
        </button>
      ) : (
        <MemoItem
          key={memo.id}
          readOnly={readOnly}
          recyclable={recyclable}
          drafts={drafts}
          resumeMemoId={resumeMemoId}
          reopenTab={reopenTab}
          onTabEdit={onTabEdit}
          onEditing={onEditing}
          recentMemos={recentMemos}
          knownTags={knownTags}
          memo={memo}
          onEdit={onEdit}
          onRemove={onRemove}
          onPin={onPin}
          onTagClick={onTagClick}
          onLinkClick={onLinkClick}
          onOpen={onOpen}
          reading={reading}
          onAnnotate={onAnnotate}
          readImage={readImage}
          onAddImage={onAddImage}
        />
      ))}
      {controls && count > 1 && <PageBar paging={controls} total={ordered.length} dates={dates} bottom />}
    </div>
  )
}
