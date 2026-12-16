/**
 * The tag manager in Settings: add a tag to the vocabulary, delete a tag
 * everywhere it appears.
 *
 * Deletion is the destructive one, so pressing 删除 opens a floating
 * confirmation dialog over the page: it names the tag, says how many notes will
 * lose it, and only the dialog's own 删除 button performs the change. Escape,
 * clicking the backdrop or 取消 all dismiss without writing anything; 取消 is
 * focused by default so Enter never deletes by accident. Adding an existing tag
 * is harmless and just reports the spelling already stored.
 *
 * @module @flomo/ui/TagManager
 */

import type * as React from 'react'
import { useState } from 'react'

import type { TagAddResult, TagRemoveResult, TagStat } from '@flomo/core'

export interface TagManagerProps {
  /** The vocabulary: tags from memos plus ones added by hand (count 0). */
  tags: readonly TagStat[]
  /** Add a tag; throws with a user-facing message when the name is invalid. */
  onAdd: (tag: string) => TagAddResult
  /** Delete a tag from every memo. */
  onRemove: (tag: string) => TagRemoveResult
}

/**
 * The tag management card body.
 * @param props - the list and the two mutations.
 * @returns the form, the vocabulary list, status lines and the delete dialog.
 */
export function TagManager({ tags, onAdd, onRemove }: TagManagerProps): React.ReactElement {
  const [draft, setDraft] = useState('')
  const [notice, setNotice] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  /** The tag whose delete dialog is open; null when no dialog is showing. */
  const [pending, setPending] = useState<TagStat | null>(null)

  const add = (): void => {
    setNotice(null)
    setError(null)
    if (draft.trim() === '') {
      setError('先输入标签名。')
      return
    }
    try {
      const result = onAdd(draft)
      if (result.added) {
        setNotice(`已添加标签 #${result.tag}。`)
        setDraft('')
      } else {
        setError(`标签 #${result.tag} 已经存在。`)
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : '添加失败。')
    }
  }

  const confirmDelete = (stat: TagStat): void => {
    setNotice(null)
    setError(null)
    setPending(null)
    try {
      const result = onRemove(stat.tag)
      const parts: string[] = []
      if (result.memos > 0) parts.push(`已从 ${result.memos} 条笔记的正文中移除 #${result.tag}`)
      if (result.listed) parts.push(`已从标签列表删除 #${result.tag}`)
      setNotice(parts.length > 0 ? `${parts.join('，')}。` : `没有找到可删除的 #${result.tag}。`)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : '删除失败。')
    }
  }

  return (
    <div>
      <p className="fl-review-note">
        删除标签会把它从所有笔记的正文里移除（只删真正的标签，代码块和链接不动）；
        添加一个还没有笔记使用的标签，它会以 0 条留在列表里，写笔记时也能被补全。
      </p>

      <form
        onSubmit={(event) => {
          event.preventDefault()
          add()
        }}
        style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 12 }}
      >
        <input
          className="fl-input"
          style={{ flex: 1, minWidth: 180 }}
          value={draft}
          spellCheck={false}
          placeholder="新标签名（不用写 #，不能有空格）"
          aria-label="新标签名"
          onChange={(event) => setDraft(event.target.value)}
        />
        <button type="submit" className="fl-button fl-button-primary">
          添加标签
        </button>
      </form>

      {notice !== null ? (
        <p className="fl-review-note" role="status" style={{ marginTop: 8 }}>
          {notice}
        </p>
      ) : null}
      {error !== null ? (
        <div className="fl-gate-error" role="alert">
          {error}
        </div>
      ) : null}

      {tags.length === 0 ? (
        <p className="fl-recovery-hint" style={{ marginTop: 12 }}>
          还没有标签。在上面输入一个名字，或在笔记里写 #标签。
        </p>
      ) : (
        <ul
          style={{
            listStyle: 'none',
            margin: '12px 0 0',
            padding: 0,
            maxHeight: 360,
            overflowY: 'auto',
          }}
        >
          {tags.map((stat) => (
            <li
              key={stat.tag}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                padding: '6px 0',
                borderBottom: '1px dashed var(--flomo-border)',
              }}
            >
              <span style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>
                #{stat.tag}
                {stat.count === 0 ? (
                  <span className="fl-review-note"> · 未使用</span>
                ) : null}
              </span>
              <span className="fl-review-note" style={{ whiteSpace: 'nowrap' }}>
                {stat.count} 条
              </span>
              <button
                type="button"
                className="fl-button"
                aria-label={`删除标签 ${stat.tag}`}
                onClick={() => {
                  setNotice(null)
                  setError(null)
                  setPending(stat)
                }}
              >
                删除
              </button>
            </li>
          ))}
        </ul>
      )}

      {pending !== null ? (
        <div
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setPending(null)
          }}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.stopPropagation()
              setPending(null)
            }
          }}
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 1300,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 16,
            background: 'rgba(20, 20, 20, 0.38)',
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="tag-delete-title"
            aria-describedby="tag-delete-desc"
            style={{
              width: 'min(400px, 100%)',
              padding: 22,
              borderRadius: 14,
              background: 'var(--flomo-bg, #fff)',
              color: 'var(--flomo-text, #2b2b2b)',
              boxShadow: '0 18px 50px rgba(0, 0, 0, 0.24)',
            }}
          >
            <h3
              id="tag-delete-title"
              className="fl-settings-title"
              style={{ marginTop: 0, overflowWrap: 'anywhere' }}
            >
              删除标签 #{pending.tag}？
            </h3>
            <p id="tag-delete-desc" className="fl-review-note" style={{ marginTop: 8 }}>
              {pending.count > 0
                ? `会从 ${pending.count} 条笔记的正文里移除这个标签。`
                : '这个标签是手动添加的，目前没有笔记使用它。'}
              只删标签本身，代码块、行内代码和链接里的 # 不受影响；保存后其他设备同步生效。
              删除后无法一键恢复，只能手动重新加上。
            </p>
            <div
              style={{
                display: 'flex',
                justifyContent: 'flex-end',
                gap: 8,
                marginTop: 18,
              }}
            >
              <button
                type="button"
                className="fl-button"
                autoFocus
                onClick={() => setPending(null)}
              >
                取消
              </button>
              <button
                type="button"
                className="fl-button fl-button-danger"
                onClick={() => confirmDelete(pending)}
              >
                删除标签
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}
