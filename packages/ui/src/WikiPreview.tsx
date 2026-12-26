import { useEffect, useState } from 'react'
import { resolveLinkTarget, dayOf, outlineText, proseText } from '@flomo/core'
import type { Memo } from '@flomo/core'

export function WikiPreview({ memos }: { memos: readonly Memo[] }) {
  const [card, setCard] = useState<{ name: string; notes: Memo[]; left: number; top: number }>()
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>
    let anchor: HTMLElement | null = null
    const hide = () => { clearTimeout(timer); anchor = null; setCard(undefined) }
    const hover = (e: Event) => {
      const node = (e.target as Element)?.closest<HTMLElement>('[data-wiki]')
      if (node === anchor) return
      hide()
      if (!node || !node.dataset.wiki) return
      anchor = node
      timer = setTimeout(() => {
        if (!node.isConnected) return
        const name = node.dataset.wiki!
        const notes = resolveLinkTarget(name, memos)
        const box = node.getBoundingClientRect()
        setCard({ name, notes, left: Math.max(8, Math.min(box.left, innerWidth - 324)),
          top: box.bottom + 210 > innerHeight ? Math.max(6, box.top - 208) : box.bottom + 6 })
      }, 350)
    }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') hide() }
    document.addEventListener('mouseover', hover)
    document.addEventListener('focusin', hover)
    document.addEventListener('keydown', key)
    document.addEventListener('pointerdown', hide)
    window.addEventListener('scroll', hide, true)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('mouseover', hover)
      document.removeEventListener('focusin', hover)
      document.removeEventListener('keydown', key)
      document.removeEventListener('pointerdown', hide)
      window.removeEventListener('scroll', hide, true)
    }
  }, [memos])
  if (!card) return null
  return <aside className="fl-wiki-preview" role="tooltip" style={{ left: card.left, top: card.top }}>
    <strong>{card.name} · {card.notes.length} 条相关笔记</strong>
    {card.notes.slice(0, 3).map(note => <div key={note.id}>
      <small>{dayOf(note.createdAt).slice(5)}</small> {proseText(outlineText(note.content)).replace(/\s+/g, ' ').slice(0, 100)}
    </div>)}
  </aside>
}
