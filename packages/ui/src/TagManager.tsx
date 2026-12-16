/**
 * The tag manager in Settings: add a tag to the vocabulary, delete a tag
 * everywhere it appears.
 *
 * Deletion is the destructive one, so each row asks for confirmation inline
 * before anything is written; a tag that a memo still carries says how many
 * notes will lose it. Adding an existing tag is harmless and just reports the
 * spelling already stored.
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
 * @returns the form, the vocabulary list and status lines.
 */
export function TagManager({ tags, onAdd, onRemove }: TagManagerProps): React.ReactElement {
  const [draft, setDraft] = useState('')
  const [notice, setNotice] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [confirming, setConfirming] = useState<string | null>(null)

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

  const remove = (tag: string): void => {
    setNotice(null)
    setError(null)
    try {
      const result = onRemove(tag)
      setConfirming(null)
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
      {confirming !== null ? (
        <p className="fl-recovery-hint" style={{ marginTop: 8 }}>
          确认删除 <strong>#{confirming}</strong>？会从所有带这个标签的笔记正文里移除它，
          保存后其他设备同步生效。
        </p>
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
            maxHeight: 320,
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
              {confirming === stat.tag ? (
                <>
                  <button
                    type="button"
                    className="fl-button fl-button-danger"
                    onClick={() => remove(stat.tag)}
                  >
                    确认删除
                  </button>
                  <button
                    type="button"
                    className="fl-button"
                    onClick={() => setConfirming(null)}
                  >
                    取消
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className="fl-button"
                  aria-label={`删除标签 ${stat.tag}`}
                  onClick={() => {
                    setConfirming(stat.tag)
                    setNotice(null)
                    setError(null)
                  }}
                >
                  删除
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
