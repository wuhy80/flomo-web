import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent, RefObject } from 'react'
import { dayOf, insideInlineSpan, isInsideFence, memoFragmentAtCaret, outlineText, suggestTags, tagFragmentAtCaret } from '@flomo/core'
import type { Memo, TagStat } from '@flomo/core'
import { followsEmailName } from './format-tools.ts'
import { insertWiki, suggestWiki, wikiFragment } from './wiki-suggestions.ts'
import { slashEdit, slashFragment, slashOptions, snippets } from './slash-commands.ts'
import type { SlashActions } from './slash-commands.ts'

/** Completions share keyboard navigation and replace only the active fragment. */
export function useEditorSuggestions(
  field: RefObject<HTMLTextAreaElement>,
  setText: (text: string, caret: number) => void,
  tags: readonly TagStat[],
  memos: readonly Memo[],
  commands?: SlashActions,
) {
  const [fragment, setFragment] = useState<{ kind: '#' | '@' | '[[' | '/'; start: number; query: string } | null>(null)
  const [active, setActive] = useState(0)
  const list = useRef<HTMLDivElement>(null)
  const close = useCallback(() => setFragment(null), [])
  const sync = useCallback(() => {
    const el = field.current
    if (!el || el.selectionStart !== el.selectionEnd) return close()
    const { value, selectionStart: caret } = el
    const memo = memoFragmentAtCaret(value, caret)
    const tag = tagFragmentAtCaret(value, caret)
    // A heading command can fire input just after its #, before the final
    // caret position is restored. Don't open the tag menu over the toolbar.
    const heading = tag && !tag.query && /^ {0,3}#{1,6}[ \t]/.test(
      value.slice(value.lastIndexOf('\n', caret - 1) + 1, caret + 7),
    )
    const inAddress = memo && followsEmailName(value, memo.start)
    const next = (commands && slashFragment(value, caret)) ?? wikiFragment(value, caret) ?? (memo && !inAddress && !memo.query.startsWith('[') && !isInsideFence(value, caret) && !insideInlineSpan(value, memo.start)
      ? { ...memo, kind: '@' as const }
      : tag && !heading ? { ...tag, kind: '#' as const } : null)
    // Browsers may emit select on keyup even when ArrowDown didn't move the caret.
    if (fragment?.start === next?.start && fragment?.kind === next?.kind && fragment?.query === next?.query) return
    setActive(0)
    setFragment(next)
  }, [close, field, fragment, commands])

  const canPickImage = !!commands?.image
  const options = useMemo<{ text: string; label: string; detail: string; icon?: string }[]>(() => {
    if (!fragment) return []
    if (fragment.kind === '/') return slashOptions(fragment.query, canPickImage, snippets(commands?.drafts))
    if (fragment.kind === '[[') return suggestWiki(fragment.query, tags, memos)
    if (fragment.kind === '#') {
      const matches = suggestTags(fragment.query, tags)
      if (matches.length === 1 && matches[0]?.tag === fragment.query) return []
      return matches.map(({ tag, count }) => ({ text: '#' + tag, label: '#' + tag, detail: String(count) }))
    }
    const query = fragment.query.toLowerCase()
    return memos.filter((memo) => !query || outlineText(memo.content).toLowerCase().includes(query)).slice(0, 8)
      .map((memo) => ({
        text: `@[${memo.id}]`,
        label: outlineText(memo.content).split('\n')[0]?.slice(0, 40) || '（空）',
        detail: dayOf(memo.createdAt).slice(5),
      }))
  }, [fragment, tags, memos, canPickImage, commands?.drafts])

  useEffect(() => {
    const menu = list.current
    const item = menu?.children[active] as HTMLElement | undefined
    if (!menu || !item) return
    if (fragment?.kind !== '/') item.scrollIntoView({ block: 'nearest' })
    else if (item.offsetTop < menu.scrollTop) menu.scrollTop = item.offsetTop
    else if (item.offsetTop + item.offsetHeight > menu.scrollTop + menu.clientHeight) {
      menu.scrollTop = item.offsetTop + item.offsetHeight - menu.clientHeight
    }
  }, [active, options])

  const accept = (index: number) => {
    const el = field.current
    const selected = options[index]
    if (!el || !fragment || !selected) return
    if (fragment.kind === '/' && commands) {
      close()
      const edit = slashEdit(el.value, el.selectionEnd, selected.text, snippets(commands.drafts))
      if (!edit || el.selectionStart !== el.selectionEnd) return
      setText(edit.value, edit.caret)
      if (selected.text === 'table') commands.table()
      if (selected.text === 'image') commands.image?.()
      return
    }
    if (fragment.kind === '[[') {
      const edit = insertWiki(el.value, fragment.start, el.selectionEnd, selected.text)
      setText(edit.value, edit.caret)
      close()
      return
    }
    const prefix = el.value.slice(0, fragment.start) + selected.text + ' '
    setText(prefix + el.value.slice(el.selectionEnd), prefix.length)
    close()
  }

  const handleKey = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (!options.length || event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) return false
    switch (event.key) {
      case 'ArrowUp':
      case 'ArrowDown':
        setActive((active + (event.key === 'ArrowUp' ? -1 : 1) + options.length) % options.length)
        break
      case 'Tab':
      case 'Enter':
        accept(active)
        break
      case 'Escape':
        close()
        break
      default:
        return false
    }
    event.preventDefault()
    return true
  }

  const menu = options.length > 0 ? (
    <div ref={list} className={fragment?.kind === '/' ? 'fl-suggest fl-slash' : 'fl-suggest'} role="listbox"
      aria-label={fragment?.kind === '/' ? '快捷命令' : fragment?.kind === '[[' ? '双链建议' : fragment?.kind === '@' ? '快速引用' : '标签建议'}>
      {options.map((option, index) => (
        <button
          key={option.text}
          type="button"
          role="option"
          tabIndex={-1}
          aria-selected={index === active}
          className={fragment?.kind === '@' ? 'fl-suggest-item fl-suggest-memo' : 'fl-suggest-item'}
          data-active={index === active}
          onMouseDown={(event) => event.preventDefault()}
          onMouseMove={() => { if (fragment?.kind === '/' && index !== active) setActive(index) }}
          onClick={() => accept(index)}
        >
          {option.icon && <span className="fl-slash-glyph" aria-hidden="true">{option.icon}</span>}
          <span className="fl-suggest-memo-text">{fragment?.kind === '[[' ? option.text : option.label}</span>
          <span className="fl-nav-count">{option.detail}</span>
        </button>
      ))}
    </div>
  ) : null
  return { sync, close, handleKey, menu }
}
