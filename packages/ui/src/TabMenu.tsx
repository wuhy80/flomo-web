import { useLayoutEffect, useRef } from 'react'
import { noteTitle } from './note-tabs.ts'
import type { useNoteTabs } from './useNoteTabs.ts'

export interface MenuAnchor { id: string; trigger: HTMLElement; x: number; y: number }

export function TabMenu({ notes, anchor, dismiss }: {
  notes: ReturnType<typeof useNoteTabs>; anchor: MenuAnchor; dismiss: () => void
}) {
  const node = useRef<HTMLDivElement>(null)
  const { id, trigger, x, y } = anchor
  const index = notes.tabs.findIndex(m => m.id === id)
  const pinned = notes.pinned.includes(id)
  const start = pinned ? 0 : notes.pinned.length
  const end = pinned ? notes.pinned.length : notes.tabs.length
  useLayoutEffect(() => {
    const menu = node.current!
    const fit = (point: number, space: number) => Math.max(6, Math.min(point, space - 6))
    menu.style.left = fit(x, innerWidth - menu.offsetWidth) + 'px'
    menu.style.top = fit(y, innerHeight - menu.offsetHeight) + 'px'
    menu.querySelector('button')?.focus({ preventScroll: true })
    const initial = trigger.getBoundingClientRect()
    const scroll = () => {
      const now = trigger.getBoundingClientRect()
      if (initial.top !== now.top || initial.left !== now.left) dismiss()
    }
    const outside = (event: Event) => {
      if (!menu.contains(event.target as Node) && !trigger.contains(event.target as Node)) dismiss()
    }
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('focusin', outside, true)
    document.addEventListener('scroll', scroll, true)
    window.addEventListener('resize', dismiss)
    return () => {
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('focusin', outside, true)
      document.removeEventListener('scroll', scroll, true)
      window.removeEventListener('resize', dismiss)
    }
  }, [anchor, dismiss])
  const close = () => {
    dismiss()
    trigger.focus({ preventScroll: true })
  }
  const item = (label: string, run: () => void, disabled = false, title?: string) =>
    <button type="button" role="menuitem" tabIndex={-1} title={title} className="fl-memo-menu-item" disabled={disabled}
      onClick={() => { close(); run() }}>{label}</button>
  return <div className="fl-memo-menu fl-tab-menu" ref={node} role="menu" aria-label="标签操作"
    onKeyDown={event => {
      const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button:enabled'))
      const from = items.indexOf(event.target as HTMLButtonElement)
      const count = items.length
      if (event.key === 'Escape' || event.key === 'Tab') {
        event.preventDefault()
        event.stopPropagation()
        return close()
      }
      const next = event.key === 'ArrowDown' ? (from + 1) % count : event.key === 'ArrowUp' ?
        (from + count - 1) % count : event.key === 'Home' ? 0 : event.key === 'End' ? count - 1 : -1
      if (next < 0) return
      event.preventDefault()
      items[next]?.focus()
    }}>
    <small>{noteTitle(notes.tabs[index]!)}</small>
    {item(pinned ? '取消固定标签' : '固定标签', () => notes.pin(id))}
    {item('向左移动', () => notes.move(id, index - 1), index <= start)}
    {item('向右移动', () => notes.move(id, index + 1), index + 1 >= end)}
    <hr className="fl-memo-menu-divider"/>
    {item('关闭标签', () => notes.close(id), pinned)}
    {item('关闭其他标签', () => notes.close(id, 'others'), notes.tabs.length - notes.pinned.length <= (pinned ? 0 : 1))}
    {item('关闭右侧标签', () => notes.close(id, 'right'), Math.max(notes.pinned.length, index + 1) >= notes.tabs.length)}
    {item('恢复最近关闭的标签', notes.reopen, !notes.lastClosed, notes.lastClosed && noteTitle(notes.lastClosed))}
  </div>
}
