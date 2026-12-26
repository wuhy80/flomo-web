/** TODO views share one encrypted task tree, one editor and one keyboard layer. */

import type * as React from 'react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'

import { QUADRANTS, findTodo, flattenTodos, groupCompletedByDay, dayOf, sourceRow, todoLinks, todoDueState, todoQuadrant, walkTodos } from '@flomo/core'
import { TaskCalendar, TaskFields, TaskStats } from './TaskTools.tsx'
import { bySchedule, emptyFilter, futureDay, matchesTask, parseTask, quadrantPatch, repeatLabel, taskViews, todayGroup } from './todo-planner.ts'
import type { TaskView } from './todo-planner.ts'
import { shiftDay } from './diary-review.ts'
import type { Memo, TodoSource } from '@flomo/core'
import type { TodoBatch } from './session.ts'
import { isTypingTarget } from './shortcuts.ts'
import type { CompletedDayGroup, Todo, TodoPatch, TodoPriority } from '@flomo/core'
import type { TodoQuickFields } from './session.ts'
import type { AiConfig } from './ai-insights.ts'
import { requestTaskSplit } from './ai-tasks.ts'
import type { SplitPriority } from './ai-tasks.ts'

import { MarkdownBody } from './MarkdownBody.tsx'
import { groupArchivedByMonth } from './archive.ts'

function guardComposition(event: React.KeyboardEvent) {
  if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) event.stopPropagation()
}

/** The checklist's mutation callbacks, all optional so a backend without todo
 * support can render the panel as a pointer to the web app instead. */
export interface TodoHandlers {
  /** Add a task at the top, or as a child when a parent is given. */
  onAdd?: (content: string, parentId?: string | null) => void
  /**
   * Add a task with the composer chips' fields — shown only when present, so a
   * backend that speaks plain {@linkcode onAdd} never sees a chip it cannot honour.
   * Returns the stored task; the AI splitter hangs subtasks off the returned id.
   */
  onAddFields?: (fields: TodoQuickFields, parentId?: string | null) => Todo
  /** Replace a task's title. */
  onEdit?: (id: string, content: string) => void
  /** Rewrite a task's detail fields; null clears one. */
  onUpdate?: (id: string, patch: TodoPatch) => void
  /** Complete or reopen a task — the vault cascades to its subtree. */
  onToggle?: (id: string, done?: boolean) => void
  /** Delete one task with its subtree. */
  onRemove?: (id: string) => void
  /** Demote a task under the sibling above it. */
  onIndent?: (id: string) => void
  /** Promote a task to its parent's level. */
  onOutdent?: (id: string) => void
  /** Swap a task with the sibling above (−1) or below (+1). */
  onMove?: (id: string, dir: -1 | 1) => void
  /** Land a dragged task under the row it was released on, as its last child. */
  onMoveUnder?: (id: string, parentId: string) => void
  /** Reorder a dragged task directly before or after the row it touched. */
  onMoveBeside?: (id: string, targetId: string, side: 'before' | 'after') => void
  /** Drop every completed task. */
  onClearCompleted?: () => void
}

export interface TodoViewProps extends TodoHandlers {
  /** The whole forest, in stored order; grouping happens here. */
  todos: readonly Todo[]
  trash?: readonly Todo[]
  canUndo?: boolean
  onBatch?: (action: TodoBatch) => void
  onSource?: (ref: TodoSource) => void
  hasDraft?: (source: TodoSource) => boolean
  memos?: readonly Memo[]
  aiConfig?: AiConfig
  /** Open the host's settings page, so the AI dialog can route to setup. */
  onOpenSettings?: () => void
}

/**
 * Local `YYYY-MM-DD`, the exact shape the due field stores. Due dates carry no
 * timezone, so "today" for grouping and chips must be cut from the same cloth.
 * @param date - the day to key.
 * @returns the key.
 */
function dateKeyOf(date: Date): string {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

/**
 * 「11月5日」 from `"2026-11-05"` — chips stay short, the title carries the rest.
 * @param due - the stored date-only string.
 * @returns the label.
 */
function dueLabel(due: string): string {
  const [y, m, d] = due.split('-')
  return (Number(y) === new Date().getFullYear() ? '' : y + '年') + `${Number(m)}月${Number(d)}日`
}

/**
 * The first meaningful line of a description, for the row's inline preview —
 * the list should show there is something to read without opening the card.
 * Markdown furniture (headings, quotes, list markers, emphasis marks) is
 * stripped so the preview reads as prose.
 * @param notes - the stored markdown description.
 * @returns the preview line, or null when there is nothing to show.
 */
function notesSnippet(notes: string | undefined): string | null {
  if (notes === undefined) return null
  for (const raw of notes.split('\n')) {
    const line = raw
      .trim()
      .replace(/^#{1,6}\s+/, '')
      .replace(/^>\s?/, '')
      .replace(/^[-*+]\s+(?:\[[ xX]\]\s?)?/, '')
      .replace(/^\d+\.\s+/, '')
      .replace(/\*\*|__|`/g, '')
      .trim()
    if (line !== '') return line
  }
  return null
}

/**
 * One row's checkbox, round like Google Tasks' and green once ticked.
 * @param props - the todo and its toggle callback.
 * @returns the checkbox element.
 */
function TodoCheck({
  todo,
  onToggle,
}: {
  todo: Todo
  onToggle?: (id: string, done?: boolean) => void
}): React.ReactElement {
  const done = todo.completedAt !== undefined
  return (
    <button
      type="button"
      className="fl-todo-check"
      data-done={done}
      aria-pressed={done}
      aria-label={done ? `标记「${todo.content}」为未完成` : `完成「${todo.content}」`}
      title={done ? '标记为未完成' : '标记为已完成'}
      onClick={() => onToggle?.(todo.id)}
    >
      {done ? '✓' : ''}
    </button>
  )
}

/** The priority chip: a bare P1/P2/P3, colour-coded by heat. */
function PriorityChip({ priority }: { priority: TodoPriority }): React.ReactElement {
  return (
    <span className="fl-todo-priority" data-priority={priority}>
      {priority}
    </span>
  )
}

/** The due-date chip: green when due today, orange inside three days, red past. */
function DueBadge({ due, done }: { due: string; done: boolean }): React.ReactElement | null {
  const state = todoDueState(due)
  const isToday = due === dateKeyOf(new Date())
  const kind = done ? 'later' : isToday ? 'today' : state
  const text =
    kind === 'today' ? '今天' : kind === 'overdue' ? `逾期 ${dueLabel(due)}` : dueLabel(due)
  return (
    <span className="fl-todo-due" data-state={kind} title={`截止日期 ${due}`}>
      {kind === 'overdue' ? text : text + '截止'}
    </span>
  )
}

/**
 * A textarea that grows with its content — the description starts at a
 * comfortable few lines and stretches as it is written, instead of parking
 * three visible rows behind a scrollbar.
 * @param props - controlled value, sizing floor and the usual handlers.
 * @returns the textarea element.
 */
function AutoTextarea({
  value,
  placeholder,
  ariaLabel,
  minHeight,
  onChange,
  onBlur,
  onKeyDown,
}: {
  value: string
  placeholder: string
  ariaLabel: string
  minHeight: number
  onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => void
  onBlur?: () => void
  onKeyDown?: (event: React.KeyboardEvent<HTMLTextAreaElement>) => void
}): React.ReactElement {
  const ref = useRef<HTMLTextAreaElement>(null)
  useLayoutEffect(() => {
    const el = ref.current
    if (el === null) return
    el.style.height = 'auto'
    el.style.height = `${el.scrollHeight}px`
  }, [value])
  return (
    <textarea
      ref={ref}
      className="fl-todo-notes-input"
      style={{ minHeight }}
      value={value}
      placeholder={placeholder}
      aria-label={ariaLabel}
      onChange={onChange}
      onBlur={onBlur}
      onKeyDown={onKeyDown}
    />
  )
}

/**
 * The detail card under a row: description with markdown, priority, due date
 * and the subtask add row.
 *
 * Every field commits as it changes — select and date on change, description
 * on blur — because a checklist has no save button to forget. The card keys on
 * the task's id, so switching tasks starts from that task's fields.
 * @param props - the task, its update and child-add callbacks, and close.
 * @returns the card element.
 */
function TodoDetail({
  todo,
  onUpdate,
  onAdd,
  onExpand,
  onClose,
}: {
  todo: Todo
  onUpdate?: (id: string, patch: TodoPatch) => void
  onAdd?: (content: string, parentId?: string | null) => void
  /** Ensures the task's subtree is visible — a new subtask must be seen. */
  onExpand?: (id: string) => void
  onClose: () => void
}): React.ReactElement {
  const [notes, setNotes] = useState(todo.notes ?? '')
  useEffect(() => setNotes(todo.notes ?? ''), [todo.notes])
  // A description that already exists opens as formatted markdown — the card
  // is a reader first; 「编辑」 flips into the textarea to change it.
  const [preview, setPreview] = useState((todo.notes ?? '').trim() !== '')
  const [subDraft, setSubDraft] = useState('')
  const subInput = useRef<HTMLInputElement>(null)

  /** Commit the description when it actually changed; empty clears the field. */
  const commitNotes = (): void => {
    if (notes === (todo.notes ?? '')) return
    onUpdate?.(todo.id, { notes: notes.trim() === '' ? null : notes })
  }

  const addSubtask = (): void => {
    const content = subDraft.trim()
    if (content === '') return
    onAdd?.(content, todo.id)
    // A fresh subtask under a collapsed task would be invisible — open it.
    onExpand?.(todo.id)
    setSubDraft('')
    subInput.current?.focus()
  }

  return (
    <div className="fl-todo-detail">
      <div className="fl-todo-detail-fields">
        <div className="fl-todo-field">
          <span className="fl-todo-field-label">优先级</span>
          <div className="fl-todo-pri-set" role="group" aria-label="优先级">
            <button
              type="button"
              className="fl-todo-pri-opt"
              data-active={todo.priority === undefined ? 'true' : undefined}
              onClick={() => onUpdate?.(todo.id, { priority: null })}
            >
              无
            </button>
            {(['P1', 'P2', 'P3'] as const).map((priority) => (
              <button
                key={priority}
                type="button"
                className="fl-todo-pri-opt"
                data-p={priority}
                data-active={todo.priority === priority ? 'true' : undefined}
                onClick={() => onUpdate?.(todo.id, { priority })}
              >
                {priority}
              </button>
            ))}
          </div>
        </div>
      </div>
      <TaskFields value={todo} today={dayOf(new Date())} change={patch => onUpdate?.(todo.id, patch)} />

      <div className="fl-todo-notes">
        <div className="fl-todo-notes-head">
          <span className="fl-todo-field-label">任务描述</span>
          <button
            type="button"
            className="fl-todo-notes-toggle"
            aria-pressed={preview}
            onClick={() => setPreview((open) => !open)}
          >
            {preview ? '编辑' : '预览'}
          </button>
        </div>
        {preview ? (
          <div
            className="fl-todo-notes-body"
            title="双击进入编辑"
            onDoubleClick={() => setPreview(false)}
          >
            {notes.trim() === '' ? (
              <span className="fl-todo-notes-empty">还没有描述</span>
            ) : (
              <MarkdownBody content={notes} />
            )}
          </div>
        ) : (
          <AutoTextarea
            value={notes}
            minHeight={140}
            placeholder="描述这个任务，支持与笔记相同的格式"
            ariaLabel="任务描述"
            onChange={(event) => setNotes(event.target.value)}
            onBlur={commitNotes}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
                event.preventDefault()
                commitNotes()
              }
              if (event.key === 'Escape') {
                commitNotes()
                onClose()
              }
            }}
          />
        )}
      </div>

      <div className="fl-todo-subadd">
        <span className="fl-todo-add-icon" aria-hidden="true">
          ＋
        </span>
        <input
          ref={subInput}
          type="text"
          value={subDraft}
          placeholder="添加子任务"
          aria-label="添加子任务"
          onChange={(event) => setSubDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') addSubtask()
            if (event.key === 'Escape') onClose()
          }}
        />
      </div>

      <button
        type="button"
        className="fl-todo-detail-close"
        aria-label="收起详情"
        onClick={onClose}
      >
        收起
      </button>
    </div>
  )
}

/**
 * One row of the tree: checkbox, title, chips, hover actions, and — when
 * expanded — the detail card and the nested subtasks.
 *
 * The view state arrives as the raw collections and each node computes its own
 * booleans, so the recursive call cannot inherit a parent's expanded or editing
 * flag by mistake.
 * @param props - the task and the shared view state plus callbacks.
 * @returns the row element.
 */
interface RowOptions {
  tree: boolean
  mode: TaskView
  today: string
  paths: Map<string, string>
  select: (id: string) => void
  picked: string[] | null
  pick: (id: string) => void
  reveal: (id: string) => void
  source: (task: Todo) => React.ReactNode
  batch?: (action: TodoBatch) => void
}


function TodoRow({
  options,
  todo,
  editingId,
  openIds,
  detailId,
  selected,
  deleteArmed,
  onArmRemove,
  onConfirmRemove,
  onEditText,
  editText,
  onStartEdit,
  onCommitEdit,
  onCancelEdit,
  onToggleOpen,
  onExpand,
  onToggleDetail,
  dragId,
  dragSubtree,
  onDragStart,
  onDragEnd,
  onDropUnder,
  onDropBeside,
  subQuickId,
  subDraft,
  onSubDraftChange,
  onOpenSubQuick,
  onCommitSubQuick,
  onCancelSubQuick,
  handlers,
}: {
  todo: Todo
  editingId: string | null
  openIds: ReadonlySet<string>
  detailId: string | null
  options: RowOptions
  selected: string | null
  /** The id whose removal is armed, or null — passed down so children see it. */
  deleteArmed: string | null
  onArmRemove: (id: string) => void
  onConfirmRemove: (id: string) => void
  editText: string
  onEditText: (text: string) => void
  onStartEdit: (todo: Todo) => void
  onCommitEdit: () => void
  onCancelEdit: () => void
  onToggleOpen: (id: string) => void
  onExpand: (id: string) => void
  onToggleDetail: (id: string) => void
  /** The task under drag right now, or null between drags — every row reads
   * it to decide whether a hover is a valid landing. */
  dragId: string | null
  /** The dragged task's own subtree; a drop onto it would make a cycle. */
  dragSubtree: ReadonlySet<string>
  onDragStart: (id: string) => void
  onDragEnd: () => void
  onDropUnder: (id: string, parentId: string) => void
  onDropBeside: (id: string, targetId: string, side: 'before' | 'after') => void
  /** The row whose inline subtask input is open, or null between uses. */
  subQuickId: string | null
  /** The live draft of that inline input. */
  subDraft: string
  onSubDraftChange: (text: string) => void
  onOpenSubQuick: (id: string) => void
  /** Enter lands here: add the draft, keep the input open for the next one. */
  onCommitSubQuick: (id: string) => void
  onCancelSubQuick: () => void
  handlers: TodoHandlers
}): React.ReactElement {
  const { onToggle, onRemove, onUpdate, onAdd } = handlers
  const done = todo.completedAt !== undefined
  const children = todo.children ?? []
  const hasChildren = children.length > 0
  const subDone = children.filter((child) => child.completedAt !== undefined).length
  const editing = editingId === todo.id
  const open = openIds.has(todo.id)
  const detailOpen = detailId === todo.id
  const deleteArmedHere = deleteArmed === todo.id
  const snippet = notesSnippet(todo.notes)
  const subQuickOpen = subQuickId === todo.id
  // The row under the cursor answers every dragover, so the state lives here.
  // The hover splits into three bands across the row line — top edge lands
  // before it, bottom edge after it, the middle makes it a child — and `deny`
  // paints the not-allowed tint for self, descendant and done targets.
  const [dropState, setDropState] = useState<'idle' | 'child' | 'before' | 'after' | 'deny'>('idle')
  const dragActive = dragId !== null
  const dropAllowedHere = dragActive && dragId !== todo.id && !dragSubtree.has(todo.id) && !done
  const clearDrop = (): void => setDropState('idle')
  /** Which landing band the cursor is in, measured on the visible line —
   * the `li`'s own rect would stretch over the whole expanded subtree. */
  const hoverZone = (event: React.DragEvent<Element>): 'before' | 'after' | 'child' => {
    const line = event.currentTarget.querySelector(':scope > .fl-todo-line')
    if (!(line instanceof HTMLElement)) return 'child'
    const rect = line.getBoundingClientRect()
    const at = (event.clientY - rect.top) / rect.height
    return at < 0.3 ? 'before' : at > 0.7 ? 'after' : 'child'
  }
  const [schedule, setSchedule] = useState(false)
  const star = todo.plan === options.today
  const change = (patch: TodoPatch) => { onUpdate?.(todo.id, patch); setSchedule(false) }
  return (
    <li
      className={options.mode === 'quadrant' ? 'fl-todo-item fl-quad-item' : 'fl-todo-item'}
      data-done={done ? 'true' : undefined}
      data-todo-id={todo.id}
      data-selected={selected === todo.id ? 'true' : undefined}
      onClick={(e) => { e.stopPropagation(); options.select(todo.id) }}
      data-dragging={dragId === todo.id ? 'true' : undefined}
      data-drop-child={dropState === 'child' ? 'true' : undefined}
      data-drop-before={dropState === 'before' ? 'true' : undefined}
      data-drop-after={dropState === 'after' ? 'true' : undefined}
      data-drop-deny={dropState === 'deny' ? 'true' : undefined}
      draggable={!editing && !done && !detailOpen && (options.tree || options.mode === 'quadrant' || options.mode === 'calendar')}
      onDragStart={(event) => {
        event.stopPropagation()
        event.dataTransfer.setData('application/x-flomo-task', todo.id)
        event.dataTransfer.effectAllowed = 'move'
        // The default ghost drags the whole expanded subtree along; a clone of
        // just the visible line reads as "this task" instead of "this pile".
        const line = event.currentTarget.querySelector('.fl-todo-line')
        if (line instanceof HTMLElement) {
          const ghost = line.cloneNode(true) as HTMLElement
          ghost.style.cssText =
            'position:absolute;top:-9999px;left:-9999px;width:420px;padding:7px 8px;' +
            'background:#fff;border:1px solid var(--flomo-border-strong);' +
            'border-radius:var(--flomo-radius-sm);box-shadow:0 8px 24px rgba(0,0,0,0.18);'
          document.body.appendChild(ghost)
          event.dataTransfer.setDragImage(ghost, 14, 16)
          window.setTimeout(() => ghost.remove(), 0)
        }
        onDragStart(todo.id)
      }}
      onDragEnd={() => {
        clearDrop()
        onDragEnd()
      }}
      onDragOver={(event) => {
        if (!options.tree || !dragActive) return
        // Events bubble up from nested rows; only the innermost row may light
        // up, and an outer row that was lit on the way in must switch off.
        if (event.target instanceof Element && event.target.closest('[data-todo-id]') !== event.currentTarget) {
          setDropState((current) => (current === 'idle' ? current : 'idle'))
          return
        }
        if (!dropAllowedHere) {
          event.dataTransfer.dropEffect = 'none'
          setDropState((current) => (current === 'deny' ? current : 'deny'))
          return
        }
        event.preventDefault()
        event.dataTransfer.dropEffect = 'move'
        const zone = hoverZone(event)
        setDropState((current) => (current === zone ? current : zone))
      }}
      onDragLeave={(event) => {
        // Crossing into a child element fires a leave for the row itself;
        // only a departure past the row's border clears the highlight.
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) clearDrop()
      }}
      onDrop={(event) => {
        if (!options.tree) return
        event.stopPropagation()
        event.preventDefault()
        const zone = dropAllowedHere && dragId !== null ? hoverZone(event) : null
        clearDrop()
        if (zone !== null && dragId !== null) {
          if (zone === 'child') onDropUnder(dragId, todo.id)
          else onDropBeside(dragId, todo.id, zone)
        }
        onDragEnd()
      }}
    >
      <div className="fl-todo-line">
        {options.picked && !done && <input type="checkbox" aria-label={'选择「' + todo.content + '」'}
          checked={options.picked.includes(todo.id)} onChange={() => options.pick(todo.id)} />}
        {options.tree && hasChildren ? (
          <button
            type="button"
            className="fl-todo-caret"
            aria-expanded={open}
            aria-label={open ? `收起「${todo.content}」的子任务` : `展开「${todo.content}」的子任务`}
            onClick={() => onToggleOpen(todo.id)}
          >
            {open ? '▾' : '▸'}
          </button>
        ) : (
          <span className="fl-todo-caret" aria-hidden="true" />
        )}
        <TodoCheck todo={todo} onToggle={onToggle} />
        <div className="fl-todo-main">
          {editing ? (
            <input
              className="fl-todo-edit"
              type="text"
              value={editText}
              aria-label="编辑任务"
              onChange={(event) => onEditText(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') onCommitEdit()
                if (event.key === 'Escape') onCancelEdit()
              }}
              onBlur={onCommitEdit}
              autoFocus
            />
          ) : (
            <>
              <button
                type="button"
                className="fl-todo-text"
                title="点击编辑标题"
                onClick={() => onStartEdit(todo)}
              >
                {todo.content}
              </button>
              <div className="fl-todo-sub">
                {todo.priority && <button type="button" className="fl-task-link" title="修改优先级" onClick={() => setSchedule(!schedule)}>
                  <span className="fl-todo-pri-dot" data-p={todo.priority} /><PriorityChip priority={todo.priority} />
                </button>}
                {!options.tree && !done && options.paths.get(todo.id) && <button type="button" className="fl-task-link fl-quad-parent"
                  title="在全部任务中查看" onClick={() => options.reveal(todo.id)}>↳ {options.paths.get(todo.id)}</button>}
                {todo.project && <span>{todo.project}</span>}
                {todo.tags?.map(tag => <span key={tag}>#{tag}</span>)}
                {todo.source && options.source(todo)}
                {todo.repeat && <span>↻ {repeatLabel(todo.repeat)}</span>}
                {snippet && <span className="fl-todo-sub-note" title={snippet}>{snippet}</span>}
              </div>
            </>
          )}
        </div>
        {!editing && !done && <div className="fl-task-when">
          <button type="button" className="fl-task-link" aria-label={'修改「' + todo.content + '」日期和优先级'}
            title="调整日期和优先级" aria-expanded={schedule} onClick={() => setSchedule(!schedule)}>
            {todo.plan && <span>{todo.plan === options.today ? '今天' : dueLabel(todo.plan)}{todo.time && ' ' + todo.time}</span>}
            {!todo.plan && todo.time && <span>{todo.time}</span>}
            {todo.due && <DueBadge due={todo.due} done={done} />}
            {!todo.plan && !todo.due && '安排'}
            {todo.remind && ' ⏰'}
          </button>
          <button type="button" className="fl-task-star" aria-label={(star ? '取消今天计划「' : '安排到今天「') + todo.content + '」'}
            aria-pressed={star} title={star ? '取消今天计划，保留截止日' : '安排到今天，保留截止日'}
            onClick={() => onUpdate?.(todo.id, { plan: star ? null : options.today })}>{star ? '★' : '☆'}</button>
        </div>}
        {!editing ? (
          <span className="fl-todo-actions">
            {!done && onAdd !== undefined ? (
              <button
                type="button"
                className="fl-todo-act"
                title="添加子任务"
                onClick={() => onOpenSubQuick(todo.id)}
              >
                子任务
              </button>
            ) : null}
            <button
              type="button"
              className="fl-todo-act"
              aria-pressed={detailOpen}
              title="详情"
              onClick={() => onToggleDetail(todo.id)}
            >
              详情
            </button>
            <button
              type="button"
              className={deleteArmedHere ? 'fl-todo-remove fl-todo-remove-confirm' : 'fl-todo-remove'}
              aria-label={deleteArmedHere ? `确认删除「${todo.content}」及其子任务` : `删除「${todo.content}」`}
              title={deleteArmedHere ? '再次点击确认删除' : '删除'}
              data-confirm={deleteArmedHere ? 'true' : undefined}
              onClick={() =>
                deleteArmedHere ? onConfirmRemove(todo.id) : onArmRemove(todo.id)
              }
            >
              {deleteArmedHere ? '确认删除？' : '×'}
            </button>
          </span>
        ) : null}
      </div>
      {schedule && <div className="fl-task-tools">
        <button type="button" onClick={() => change({ plan: options.today })}>今天</button>
        <button type="button" onClick={() => change({ plan: shiftDay(options.today, 1) })}>明天</button>
        <label>计划<input aria-label="快捷计划日期" type="date" value={todo.plan ?? ''} onChange={e => change({ plan: e.target.value || null })} /></label>
        <label>截止<input aria-label="快捷截止日期" type="date" value={todo.due ?? ''} onChange={e => change({ due: e.target.value || null })} /></label>
        <select aria-label="快捷优先级" value={todo.priority ?? ''} onChange={e => change({ priority: e.target.value as TodoPriority || null })}>
          <option value="">无优先级</option>{['P1','P2','P3'].map(p => <option key={p}>{p}</option>)}
        </select>
        <button type="button" onClick={() => setSchedule(false)}>收起</button>
      </div>}

      {hasChildren && !done ? (
        <div className="fl-todo-subprogress">
          子任务 {subDone}/{children.length}
          <span className="fl-todo-subprogress-track">
            <i style={{ width: `${Math.round((subDone / children.length) * 100)}%` }} />
          </span>
          {!options.tree && <button type="button" className="fl-task-link" onClick={() => options.reveal(todo.id)}>查看子任务</button>}
        </div>
      ) : null}

      {subQuickOpen ? (
        <div className="fl-todo-subquick">
          <span className="fl-todo-add-icon" aria-hidden="true">
            ＋
          </span>
          <input
            type="text"
            value={subDraft}
            placeholder="添加子任务，回车确认，可连续添加"
            aria-label={`为「${todo.content}」添加子任务`}
            onChange={(event) => onSubDraftChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') onCommitSubQuick(todo.id)
              if (event.key === 'Escape') onCancelSubQuick()
            }}
            onBlur={() => onCommitSubQuick(todo.id)}
            autoFocus
          />
        </div>
      ) : null}

      {detailOpen ? (
        <>
        <div className="fl-task-tools">
          {options.batch && <button type="button" onClick={() => options.batch?.({ type: 'duplicate', id: todo.id })}>复制任务</button>}
          {todo.source && <button type="button" onClick={() => onUpdate?.(todo.id, { source: null })}>解除日记关联</button>}
          <button type="button" className="fl-todo-clear" onClick={() => {
            if (window.confirm('将任务及其子任务移到回收站？')) onConfirmRemove(todo.id)
          }}>移到回收站</button>
        </div>
        <TodoDetail
          key={todo.id}
          todo={todo}
          onUpdate={onUpdate}
          onAdd={onAdd}
          onExpand={onExpand}
          onClose={() => onToggleDetail(todo.id)}
        />
        </>
      ) : null}

      {options.tree && hasChildren && open ? (
        <ul className="fl-todo-children">
          {todo.children!.map((child) => (
            <TodoRow
              options={options}
              key={child.id}
              todo={child}
              editingId={editingId}
              openIds={openIds}
              detailId={detailId}
              selected={selected}
              deleteArmed={deleteArmed}
              onArmRemove={onArmRemove}
              onConfirmRemove={onConfirmRemove}
              editText={editText}
              onEditText={onEditText}
              onStartEdit={onStartEdit}
              onCommitEdit={onCommitEdit}
              onCancelEdit={onCancelEdit}
              onToggleOpen={onToggleOpen}
              onExpand={onExpand}
              onToggleDetail={onToggleDetail}
              dragId={dragId}
              dragSubtree={dragSubtree}
              onDragStart={onDragStart}
              onDragEnd={onDragEnd}
              onDropUnder={onDropUnder}
              onDropBeside={onDropBeside}
              subQuickId={subQuickId}
              subDraft={subDraft}
              onSubDraftChange={onSubDraftChange}
              onOpenSubQuick={onOpenSubQuick}
              onCommitSubQuick={onCommitSubQuick}
              onCancelSubQuick={onCancelSubQuick}
              handlers={handlers}
            />
          ))}
        </ul>
      ) : null}
    </li>
  )
}

/** One editable row of the split review: the draft plus its selection state. */
interface AiRow {
  title: string
  notes?: string
  priority?: SplitPriority
  due?: string
  subtasks: Array<{ title: string }>
  subSelected: boolean[]
  selected: boolean
}

/**
 * The AI split dialog: paste a meeting note, let the configured provider
 * propose tasks, edit them in place, then create the checked ones — main
 * tasks and their subtasks — in one batch.
 *
 * Nothing is created until 「创建」: the review list is the confirmation the
 * model's output always needs. The dialog needs both an AI config and a
 * todo-capable backend; the composer hides the entry when either is missing.
 * @param props - the AI settings, the task creator, and close.
 * @returns the dialog element.
 */
function AiSplitDialog({
  aiConfig,
  onAddFields,
  onBatch,
  onOpenSettings,
  onClose,
}: {
  aiConfig?: AiConfig
  onAddFields?: (fields: TodoQuickFields, parentId?: string | null) => Todo
  onBatch?: (action: TodoBatch) => void
  onOpenSettings?: () => void
  onClose: () => void
}): React.ReactElement {
  const [text, setText] = useState('')
  const [running, setRunning] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [rows, setRows] = useState<AiRow[] | null>(null)
  const configured = (aiConfig?.apiKey ?? '').trim() !== ''

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && !running) onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [running, onClose])

  const run = async (): Promise<void> => {
    if (running || aiConfig === undefined || text.trim() === '') return
    setError(null)
    setRunning(true)
    try {
      const drafts = await requestTaskSplit(aiConfig, text.trim(), dateKeyOf(new Date()))
      if (drafts.length === 0) {
        setError('AI 没有拆出可执行的任务，试试换一段行动项更明确的纪要。')
        setRows(null)
      } else {
        setRows(
          drafts.map((draft) => ({
            title: draft.title,
            notes: draft.notes,
            priority: draft.priority,
            due: draft.due,
            subtasks: draft.subtasks,
            subSelected: draft.subtasks.map(() => true),
            selected: true,
          })),
        )
      }
    } catch (caught) {
      setError(
        caught instanceof TypeError && /fetch/i.test(caught.message)
          ? '请求被浏览器跨域拦截：该服务商不允许网页直连。已验证可直连：智谱 GLM、DeepSeek 官方、Moonshot。'
          : caught instanceof Error
            ? caught.message
            : '拆分失败，请重试。',
      )
    } finally {
      setRunning(false)
    }
  }

  const patchRow = (at: number, patch: Partial<AiRow>): void => {
    setRows((current) => current?.map((row, at2) => (at2 === at ? { ...row, ...patch } : row)) ?? null)
  }
  const patchSub = (at: number, subAt: number, title: string): void => {
    setRows((current) =>
      current?.map((row, at2) =>
        at2 === at
          ? { ...row, subtasks: row.subtasks.map((sub, si) => (si === subAt ? { title } : sub)) }
          : row,
      ) ?? null,
    )
  }
  const toggleSub = (at: number, subAt: number): void => {
    setRows((current) =>
      current?.map((row, at2) =>
        at2 === at
          ? { ...row, subSelected: row.subSelected.map((on, si) => (si === subAt ? !on : on)) }
          : row,
      ) ?? null,
    )
  }

  const create = (): void => {
    if (rows === null || onAddFields === undefined) return
    if (onBatch) {
      onBatch({ type: 'add', rows: rows.filter(r => r.selected && r.title.trim()).map(r => ({
        content: r.title.trim(), notes: r.notes, priority: r.priority, due: r.due,
        subtasks: r.subtasks.flatMap((sub, i) => r.subSelected[i] && sub.title.trim() ? [sub.title.trim()] : []),
      })) })
      onClose()
      return
    }
    let created = 0
    for (const row of rows) {
      if (!row.selected) continue
      const parent = onAddFields({
        content: row.title.trim(),
        notes: row.notes,
        priority: row.priority,
        due: row.due,
      })
      created += 1
      row.subtasks.forEach((sub, subAt) => {
        if (!row.subSelected[subAt]) return
        onAddFields({ content: sub.title.trim() }, parent.id)
        created += 1
      })
    }
    if (created > 0) onClose()
  }

  const taskCount = rows?.filter((row) => row.selected).length ?? 0
  const subCount =
    rows?.reduce((sum, row) => sum + (row.selected ? row.subSelected.filter(Boolean).length : 0), 0) ?? 0

  return (
    <div
      className="fl-todo-ai-mask"
      onClick={(event) => {
        if (event.target === event.currentTarget && !running) onClose()
      }}
    >
      <div className="fl-todo-ai" role="dialog" aria-label="AI 拆分任务">
        <h3>✨ AI 拆分任务</h3>

        {rows === null ? (
          <>
            <textarea
              className="fl-todo-ai-text"
              value={text}
              placeholder="粘贴会议纪要或工作笔记，AI 提取其中的行动项，拆成任务后由你确认创建…"
              aria-label="要拆分的纪要文本"
              onChange={(event) => setText(event.target.value)}
            />
            {!configured ? (
              <div className="fl-todo-ai-setup">
                还没有配置 AI 服务。先到「设置 → AI 服务」填写 API Key（支持智谱 GLM、DeepSeek、Moonshot 等预设）。
                {onOpenSettings ? (
                  <button type="button" className="fl-todo-ai-setup-btn" onClick={onOpenSettings}>
                    打开设置
                  </button>
                ) : null}
              </div>
            ) : null}
            {error !== null ? <div className="fl-todo-ai-error">{error}</div> : null}
            <div className="fl-todo-ai-foot">
              <span className="fl-todo-ai-note">纪要文本会明文发送到你配置的 AI 服务{aiConfig ? `（${aiConfig.model}）` : ''}</span>
              <button type="button" className="fl-todo-ai-ghost" onClick={onClose} disabled={running}>
                取消
              </button>
              <button
                type="button"
                className="fl-todo-ai-run"
                onClick={run}
                disabled={running || !configured || text.trim() === ''}
              >
                {running ? '正在拆分…' : '开始拆分'}
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="fl-todo-ai-review">
              {rows.map((row, at) => (
                <div className="fl-todo-ai-group" key={at}>
                  <div className="fl-todo-ai-row">
                    <input
                      type="checkbox"
                      checked={row.selected}
                      aria-label={`创建任务：${row.title}`}
                      onChange={() => patchRow(at, { selected: !row.selected })}
                    />
                    <input
                      type="text"
                      value={row.title}
                      aria-label="任务标题"
                      onChange={(event) => patchRow(at, { title: event.target.value })}
                    />
                    <select
                      value={row.priority ?? ''}
                      aria-label="优先级"
                      onChange={(event) =>
                        patchRow(at, {
                          priority: event.target.value === '' ? undefined : (event.target.value as SplitPriority),
                        })
                      }
                    >
                      <option value="">无优先级</option>
                      <option value="P1">P1</option>
                      <option value="P2">P2</option>
                      <option value="P3">P3</option>
                    </select>
                    <input
                      type="date"
                      value={row.due ?? ''}
                      aria-label="期望结束日期"
                      onChange={(event) =>
                        patchRow(at, { due: event.target.value === '' ? undefined : event.target.value })
                      }
                    />
                  </div>
                  {row.notes !== undefined ? (
                    <div className="fl-todo-ai-notes" title={row.notes}>
                      {row.notes}
                    </div>
                  ) : null}
                  {row.subtasks.map((sub, subAt) => (
                    <div className="fl-todo-ai-row fl-todo-ai-row-sub" key={subAt}>
                      <input
                        type="checkbox"
                        checked={row.subSelected[subAt]}
                        aria-label={`创建子任务：${sub.title}`}
                        onChange={() => toggleSub(at, subAt)}
                      />
                      <input
                        type="text"
                        value={sub.title}
                        aria-label="子任务标题"
                        onChange={(event) => patchSub(at, subAt, event.target.value)}
                      />
                    </div>
                  ))}
                </div>
              ))}
            </div>
            {error !== null ? <div className="fl-todo-ai-error">{error}</div> : null}
            <div className="fl-todo-ai-foot">
              <span className="fl-todo-ai-note">
                将创建 {taskCount} 个任务{subCount > 0 ? `（含 ${subCount} 条子任务）` : ''}
              </span>
              <button type="button" className="fl-todo-ai-ghost" onClick={() => setRows(null)}>
                返回重拆
              </button>
              <button
                type="button"
                className="fl-todo-ai-run"
                onClick={create}
                disabled={onAddFields === undefined || taskCount === 0}
              >
                创建选中的任务
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}


export function TodoView({
  todos, trash = [], canUndo, onBatch, onSource, memos = [], hasDraft,
  onAdd,
  onAddFields,
  onEdit,
  onUpdate,
  onToggle,
  onRemove,
  onIndent,
  onOutdent,
  onMove,
  onMoveUnder,
  onMoveBeside,
  onClearCompleted,
  aiConfig,
  onOpenSettings,
}: TodoViewProps): React.ReactElement {
  const [draft, setDraft] = useState('')
  const [quick, setQuick] = useState<TodoPatch>({})
  const [composeDetailOpen, setComposeDetailOpen] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editText, setEditText] = useState('')
  const [showCompleted, setShowCompleted] = useState(true)
  const [archiveOpen, setArchiveOpen] = useState(false)
  const [archiveQuery, setArchiveQuery] = useState('')
  const [openMonths, setOpenMonths] = useState<ReadonlySet<string>>(new Set())
  const [mode, setMode] = useState<TaskView>('today')
  const [calendarDay, setCalendarDay] = useState(() => dayOf(new Date()))
  const [openIds, setOpenIds] = useState<ReadonlySet<string>>(new Set())
  const [detailId, setDetailId] = useState<string | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [deleteArmed, setDeleteArmed] = useState<string | null>(null)
  /** The task currently being dragged, or null between drags. */
  const [dragId, setDragId] = useState<string | null>(null)
  /** The row whose inline subtask input is open, plus its live draft — Enter
   * keeps the input open so several subtasks land in one sitting. */
  const [subQuickId, setSubQuickId] = useState<string | null>(null)
  const [subDraft, setSubDraft] = useState('')
  /** The AI split dialog: pasted notes in, confirmed drafts out. */
  const [aiOpen, setAiOpen] = useState(false)
  const draftInput = useRef<HTMLTextAreaElement>(null)

  const toggleTask = (id: string) => {
    const task = findTodo(todos, id)
    if (!task) return
    const pending = flattenTodos(task.children ?? []).filter(e => !e.todo.completedAt).length
    if (pending && !window.confirm('「' + task.content + '」还有 ' + pending + ' 项子任务未完成，一起标为完成？')) return
    onToggle?.(id)
  }
  const handlers: TodoHandlers = {
    onAdd: (content, parentId) => {
      onAdd?.(content, parentId)
      if (parentId && mode !== 'list') setNotice('子任务已添加，可在全部任务中展开查看')
    },
    onAddFields, onEdit, onUpdate, onToggle: toggleTask, onRemove, onIndent, onOutdent, onMove, onMoveUnder, onMoveBeside, onClearCompleted,
  }
  const [todayKey, setToday] = useState(() => dayOf(new Date()))
  useEffect(() => {
    const tick = () => setToday(dayOf(new Date()))
    const id = window.setInterval(tick, 30000)
    window.addEventListener('focus', tick)
    return () => { window.clearInterval(id); window.removeEventListener('focus', tick) }
  }, [])
  const tomorrowKey = shiftDay(todayKey, 1)
  const end = shiftDay(todayKey, 7)
  const [filter, setFilter] = useState(emptyFilter)
  const [globalSearch, setGlobalSearch] = useState(false)
  const [filterOpen, setFilterOpen] = useState(false)
  const [picked, setPicked] = useState<string[] | null>(null)
  const search = useRef<HTMLInputElement>(null)
  const [notice, setNotice] = useState('')
  const [smart, setSmart] = useState(true)
  const filterActive = Object.values(filter).some(Boolean)
  const tree = mode === 'list' && !filterActive && !globalSearch
  const flat = useMemo(() => flattenTodos(todos), [todos])
  const paths = useMemo(() => new Map(flat.map(e => [e.todo.id, e.parents.map(t => t.content).join(' › ')])), [flat])
  const all = useMemo(() => flat.map(entry => entry.todo), [flat])
  const active = useMemo(() => all.filter(t => !t.completedAt), [all])
  const matches = (t: Todo) => !!matchesTask(t, filter, todayKey, paths.get(t.id))
  const filtered = useMemo(() => filterActive ? all.filter(matches) : all, [all, paths, filter, todayKey])
  const openTasks = useMemo(() => filtered.filter(t => !t.completedAt).sort(bySchedule), [filtered])
  const completed = useMemo(() => filtered.filter(t => t.completedAt)
    .sort((a, b) => b.completedAt!.localeCompare(a.completedAt!)), [filtered])
  const counts: Partial<Record<TaskView, number>> = {
    today: active.filter(t => todayGroup(t, todayKey)).length,
    week: active.filter(t => futureDay(t, todayKey, end)).length,
    list: active.length, inbox: active.filter(t => !t.due && !t.plan).length,
    done: all.length - active.length, trash: trash.length,
  }
  const todayLabels = ['逾期', '今天到期', '此前计划', '今天计划']
  const sections = mode === 'today'
    ? todayLabels.map(label => ({
      label, items: openTasks.filter(t => todayGroup(t, todayKey) === label)
        .sort((a,b) => (label === '逾期' ? a.due!.localeCompare(b.due!) : label === '此前计划'
          ? a.plan!.localeCompare(b.plan!) : 0) || bySchedule(a, b)),
    }))
    : mode === 'week'
      ? Array.from({ length: 7 }, (_, i) => {
        const day = shiftDay(todayKey, i + 1)
        return { label: (i === 0 ? '明天 · ' : '') + dueLabel(day) + ' 周' + '日一二三四五六'[new Date(day + 'T12:00:00').getDay()],
          items: openTasks.filter(t => futureDay(t, todayKey, end) === day) }
      })
      : mode === 'inbox' ? [{ label: '尚未安排日期', items: openTasks.filter(t => !t.plan && !t.due) }]
      : [{ label: tree ? '未完成' : '匹配的任务', items: tree ? todos.filter(t => !t.completedAt) : openTasks }]
  const visibleSections = sections.filter(s => s.items.length)
  const switchView = (view: TaskView) => {
    setMode(view)
    setFilter(emptyFilter)
    setGlobalSearch(false)
    setFilterOpen(false)
    setPicked(null)
    setDetailId(null)
    setSelectedId(null)
    setDeleteArmed(null)
    setSubQuickId(null)
    setNotice('')
  }
  const setFilters = (patch: Partial<typeof filter>) => {
    setFilter(current => ({ ...current, ...patch }))
    setPicked(null)
    setSelectedId(null)
    setDeleteArmed(null)
  }
  const sources = useMemo(() => {
    const notes = new Map(memos.map(memo => [memo.id, memo]))
    const links = new Map<string, ReturnType<typeof todoLinks>>()
    for (const task of all) {
      const ref = task.source
      if (!ref) continue
      const memo = notes.get(ref.memoId)
      const key = ref.memoId + '/' + ref.day
      if (memo && !links.has(key)) links.set(key, todoLinks(memo.id, ref.day, memo.content))
    }
    return links
  }, [all, memos])
  const options: RowOptions = {
    mode, tree, today: todayKey, paths, picked, batch: onBatch,
    select: id => setSelectedId(id),
    reveal: id => {
      const entry = flat.find(e => e.todo.id === id)
      if (!entry) return
      switchView('list')
      setOpenIds(new Set([...openIds, ...entry.parents.map(t => t.id), id]))
      setSelectedId(id)
    },
    pick: id => setPicked(prev => prev?.includes(id) ? prev.filter(v => v !== id) : [...(prev ?? []), id]),
    source: task => {
      const ref = task.source!
      const row = sourceRow(sources.get(ref.memoId + '/' + ref.day) ?? [], ref)
      const warning = hasDraft?.(ref) ? '有草稿，暂缓同步' : !row ? '原文已更改，暂停同步'
        : row.done !== !!task.completedAt ? '状态不同，请核对' : ''
      return <button type="button" className="fl-task-link" onClick={() => onSource?.(row?.source ?? ref)}>
        ↗ 日记 {ref.day}{warning && ' · ' + warning}
      </button>
    },
  }
  const undo = () => { onBatch?.({ type: 'undo' }); setNotice('已撤销上一步'); setPicked(null); setDeleteArmed(null) }
  const clearDone = () => {
    if (window.confirm('将全部 ' + counts.done + ' 项已完成任务（含归档）移到回收站？未完成的任务将保留。')) {
      onClearCompleted?.()
      setNotice('已移到回收站，可撤销或恢复')
    }
  }
  const bulk = (patch?: TodoPatch) => {
    if (!picked?.length) return
    const ids = active.filter(t => picked.includes(t.id)).map(t => t.id)
    if (!patch && ids.some(id => findTodo(todos, id)?.children?.some(t => !t.completedAt && !ids.includes(t.id)))
      && !window.confirm('所选父任务的子任务也会一起完成，继续吗？')) return
    onBatch?.(patch ? { type: 'edit', ids, patch } : { type: 'complete', ids })
    setPicked(null)
    setNotice('已更新 ' + ids.length + ' 项')
  }
  const defaultPlan = mode === 'today' ? todayKey : mode === 'week' ? tomorrowKey : mode === 'calendar' ? calendarDay : undefined
  const preview = draft.split(/\r?\n/).map(line => line.trim()).filter(Boolean).map(line => {
    const parsed = smart ? parseTask(line.replace(/^[-*+]\s+(?:\[[ xX]\]\s+)?/, ''), todayKey) : { content: line }
    const defaults = !parsed.plan && !parsed.due && quick.due == null ? { plan: defaultPlan } : {}
    return { ...defaults, ...parsed, ...quick, content: parsed.content }
  })
  const first = preview[0] ?? { plan: quick.due ? undefined : defaultPlan, ...quick }
  const quickHint = preview.length > 1 ? preview.length + ' 项，将按行创建'
    : [first.plan && '计划 ' + first.plan, first.due && '截止 ' + first.due, first.time,
      first.priority, first.repeat && repeatLabel(first.repeat)].filter(Boolean).join(' · ')
  const submitDraft = () => {
    if (!preview.length) return
    if (onBatch) onBatch({ type: 'add', rows: preview })
    else for (const fields of preview.slice().reverse()) {
      if (onAddFields) onAddFields(fields)
      else onAdd?.(fields.content)
    }
    const otherDay = preview.length === 1 && mode === 'today' && !todayGroup(first, todayKey)
    setNotice('已添加 ' + preview.length + ' 项' + (otherDay ? '，可在全部任务查看' : ''))
    setDraft('')
    setQuick({})
    setSmart(true)
    draftInput.current?.focus()
  }
  const toggleQuick = (patch: TodoPatch) => {
    if (patch.plan) setQuick({ ...quick, plan: first.plan === patch.plan ? null : patch.plan })
    else setQuick({ ...quick, priority: first.priority === patch.priority ? null : patch.priority })
  }
  const { recent, archived, archivedCount } = useMemo(() => groupCompletedByDay(completed), [completed, todayKey])
  const archiveMonths = useMemo(() => groupArchivedByMonth(archived, archiveQuery), [archived, archiveQuery])
  useEffect(() => {
    if (!deleteArmed) return
    const id = window.setTimeout(() => setDeleteArmed(null), 3500)
    return () => window.clearTimeout(id)
  }, [deleteArmed])

  /** The dragged task's whole subtree — a drop onto any of it would curl the
   * forest into a cycle, so those rows refuse the drop instead. */
  const dragSubtree = useMemo(() => {
    const ids = new Set<string>()
    const root = dragId === null ? null : findTodo(todos, dragId)
    if (root !== null) walkTodos([root], (todo) => ids.add(todo.id))
    return ids
  }, [todos, dragId])

  const toggleOpen = (id: string): void => {
    setOpenIds((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  /** Open a subtree without the toggle — a newly added subtask must be seen. */
  const expandTask = (id: string): void => {
    setOpenIds((current) => new Set(current).add(id))
  }

  const startDrag = (id: string): void => setDragId(id)
  const endDrag = (): void => setDragId(null)

  /** Land a dragged task under the row it was released on, then open the
   * parent so the new nesting is seen the instant it happens. */
  const dropUnder = (id: string, parentId: string): void => {
    onMoveUnder?.(id, parentId)
    expandTask(parentId)
  }

  /** Land a dragged task as the sibling right before or after the row it was
   * released on — the row-edge reorder landing. */
  const dropBeside = (id: string, targetId: string, side: 'before' | 'after'): void => {
    onMoveBeside?.(id, targetId, side)
  }

  /** Open the inline subtask input under a row — no detail card needed. */
  const openSubQuick = (id: string): void => {
    setSubQuickId(id)
    setSubDraft('')
  }
  /** Commit the inline draft: add it under the row and keep the input open
   * for the next subtask; an empty draft just closes the input. */
  const commitSubQuick = (id: string): void => {
    const content = subDraft.trim()
    if (content === '') {
      setSubQuickId(null)
      return
    }
    handlers.onAdd?.(content, id)
    expandTask(id)
    setSubDraft('')
  }
  const cancelSubQuick = (): void => {
    setSubQuickId(null)
    setSubDraft('')
  }

  const toggleDetail = (id: string): void => {
    setDetailId((current) => (current === id ? null : id))
  }



  /** Open a row for editing with its current text. */
  const startEdit = (todo: Todo): void => {
    setEditingId(todo.id)
    setEditText(todo.content)
  }

  /** Commit the row under edit; a no-op when nothing changed or the text went empty. */
  const commitEdit = (): void => {
    if (editingId === null) return
    const content = editText.trim()
    const original = flattenTodos(todos).find((entry) => entry.todo.id === editingId)?.todo
    if (content !== '' && original !== undefined && content !== original.content) {
      onEdit?.(editingId, content)
    }
    setEditingId(null)
  }

  /** Cancel the row under edit, putting the original text back. */
  const cancelEdit = (): void => {
    setEditingId(null)
  }

  /** The ids of every task row on screen, in display order. */
  const visibleIds = (): string[] =>
    [...document.querySelectorAll('.fl-todo [data-todo-id]')]
      .map((node) => node.getAttribute('data-todo-id'))
      .filter((id): id is string => id !== null)

  const armRemove = (id: string): void => setDeleteArmed(id)
  const confirmRemove = (id: string): void => {
    setNotice('已移到回收站，可撤销或恢复')
    onRemove?.(id)
    setDeleteArmed(null)
    setSelectedId((current) => (current === id ? null : current))
  }

  // The keyboard layer. One document listener for as long as the panel is
  // mounted — it bails out on typing targets and on every modified key it does
  // not own, so the composer's accelerators and plain typing stay untouched.
  // Rebound per render on purpose: every action closes over fresh state.
  useEffect(() => {
    const moveSelection = (delta: number): void => {
      const ids = visibleIds()
      if (ids.length === 0) return
      const index = selectedId === null ? (delta > 0 ? -1 : 0) : ids.indexOf(selectedId)
      const nextIndex = index === -1 ? 0 : Math.max(0, Math.min(index + delta, ids.length - 1))
      setDeleteArmed(null)
      setSelectedId(ids[nextIndex] ?? null)
    }

    const onKeyDown = (event: KeyboardEvent): void => {
      if (aiOpen || event.isComposing || event.keyCode === 229 || event.defaultPrevented) return
      if (event.repeat && ['Delete', 'Backspace', 'x', 'X', ' '].includes(event.key)) return
      const mod = event.metaKey || event.ctrlKey
      if (mod && event.key.toLowerCase() === 'f') {
        event.preventDefault()
        const field = archiveOpen ? document.querySelector<HTMLInputElement>('.fl-archive-search') : search.current
        field?.focus()
        field?.select()
        return
      }
      if (isTypingTarget(event.target) && !(event.target === draftInput.current && !draft && mod && event.key === 'z')) return
      if (mod && !event.shiftKey && event.key.toLowerCase() === 'z' && canUndo) {
        event.preventDefault()
        undo()
        return
      }
      if (selectedId && !visibleIds().includes(selectedId)) {
        setSelectedId(null)
        if (!['ArrowDown', 'ArrowUp', 'j', 'k'].includes(event.key)) return
      }
      if (mod && event.key.toLowerCase() === 'd' && selectedId && onBatch) {
        event.preventDefault()
        onBatch({ type: 'duplicate', id: selectedId })
        setNotice('任务已复制')
        return
      }
      if (
        tree && (event.ctrlKey || event.altKey) &&
        selectedId !== null &&
        (event.key === 'ArrowUp' || event.key === 'ArrowDown')
      ) {
        event.preventDefault()
        onMove?.(selectedId, event.key === 'ArrowUp' ? -1 : 1)
        return
      }
      if (event.metaKey || event.ctrlKey || event.altKey) return

      switch (event.key) {
        case 'ArrowDown':
        case 'j':
        case 'J':
          event.preventDefault()
          moveSelection(1)
          return
        case 'ArrowUp':
        case 'k':
        case 'K':
          event.preventDefault()
          moveSelection(-1)
          return
        case 'a':
        case 'A':
          if (draftInput.current) {
            event.preventDefault()
            draftInput.current?.focus()
          }
          return
      }

      if (selectedId === null) return
      const todo = findTodo(todos, selectedId)
      if (todo === null) {
        setSelectedId(null)
        return
      }

      switch (event.key) {
        case 'Enter':
          event.preventDefault()
          startEdit(todo)
          return
        case ' ':
        case 'x':
        case 'X':
          event.preventDefault()
          toggleTask(selectedId)
          return
        case 's':
        case 'S':
          event.preventDefault()
          openSubQuick(selectedId)
          return
        case 'd':
        case 'D':
          event.preventDefault()
          toggleDetail(selectedId)
          return
        case '1':
          onUpdate?.(selectedId, { priority: 'P1' })
          return
        case '2':
          onUpdate?.(selectedId, { priority: 'P2' })
          return
        case '3':
          onUpdate?.(selectedId, { priority: 'P3' })
          return
        case '0':
          onUpdate?.(selectedId, { priority: null })
          return
        case 'Tab':
          if (!tree) return
          event.preventDefault()
          if (event.shiftKey) {
            onOutdent?.(selectedId)
          } else {
            const above = visibleIds()
            const at = above.indexOf(selectedId)
            if (at > 0) expandTask(above[at - 1] ?? '')
            onIndent?.(selectedId)
          }
          return
        case 'Delete':
        case 'Backspace':
          event.preventDefault()
          if (deleteArmed === selectedId) confirmRemove(selectedId)
          else setDeleteArmed(selectedId)
          return
        case 'Escape':
          event.preventDefault()
          if (deleteArmed !== null) setDeleteArmed(null)
          else if (detailId !== null) setDetailId(null)
          else setSelectedId(null)
          return
      }
    }

    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  })

  // Keep the selection on screen as it walks.
  useEffect(() => {
    if (selectedId === null) return
    document
      .querySelector(`.fl-todo [data-todo-id="${selectedId}"]`)
      ?.scrollIntoView({ block: 'nearest' })
  }, [selectedId, tree])

  if (onAdd === undefined) {
    return <div className="fl-empty">当前环境不支持 TODO，请在网页版使用。</div>
  }


  const doneRows = (items: readonly Todo[]): React.ReactElement => (
    <ul className="fl-todo-list">
      {items.map((todo) => (
        <TodoRow
          options={options}
          key={todo.id}
          todo={todo}
          editingId={editingId}
          editText={editText}
          onEditText={setEditText}
          onStartEdit={startEdit}
          onCommitEdit={commitEdit}
          onCancelEdit={cancelEdit}
          openIds={openIds}
          detailId={detailId}
          onToggleOpen={toggleOpen}
          onExpand={expandTask}
          onToggleDetail={toggleDetail}
          selected={selectedId}
          deleteArmed={deleteArmed}
          onArmRemove={armRemove}
          onConfirmRemove={confirmRemove}
          dragId={dragId}
          dragSubtree={dragSubtree}
          onDragStart={startDrag}
          onDragEnd={endDrag}
          onDropUnder={dropUnder}
          onDropBeside={dropBeside}
          subQuickId={subQuickId}
          subDraft={subDraft}
          onSubDraftChange={setSubDraft}
          onOpenSubQuick={openSubQuick}
          onCommitSubQuick={commitSubQuick}
          onCancelSubQuick={cancelSubQuick}
          handlers={handlers}
        />
      ))}
    </ul>
  )

  /** One completed day with its date header. */
  const doneDay = (group: CompletedDayGroup): React.ReactElement => (
    <section className="fl-todo-done-day" key={group.day}>
      <header className="fl-todo-done-day-head">
        <span>{group.label}</span>
        <span className="fl-todo-done-day-count">{group.items.length}</span>
      </header>
      {doneRows(group.items)}
    </section>
  )

  /** Enter the archive page with its newest month already expanded. */
  const openArchive = (): void => {
    setArchiveOpen(true)
    setOpenMonths(archived.length > 0 ? new Set([archived[0]!.day.slice(0, 7)]) : new Set())
  }

  const toggleMonth = (key: string): void => {
    setOpenMonths((current) => {
      const next = new Set(current)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  if (archiveOpen) {
    return (
      <div className="fl-todo" onKeyDownCapture={guardComposition}>
        <div className="fl-archive">
          <header className="fl-archive-head">
            <button type="button" className="fl-archive-back" onClick={() => setArchiveOpen(false)}>
              ← 返回
            </button>
            <h2 className="fl-archive-title">归档</h2>
            <span className="fl-archive-count">{archivedCount} 条</span>
          </header>

          <input
            type="search"
            className="fl-archive-search"
            value={archiveQuery}
            placeholder="搜索归档任务…"
            aria-label="搜索归档任务"
            onChange={(event) => setArchiveQuery(event.target.value)}
          />

          {archiveMonths.length === 0 ? (
            <div className="fl-empty">
              {archiveQuery.trim() === '' ? '还没有归档任务。' : '没有匹配的归档任务。'}
            </div>
          ) : (
            archiveMonths.map(month => {
              const open = archiveQuery.trim() !== '' || openMonths.has(month.key)
              return (
                <section className="fl-archive-month" key={month.key}>
                  <button
                    type="button"
                    className="fl-archive-month-head"
                    aria-expanded={open}
                    onClick={() => toggleMonth(month.key)}
                  >
                    <span className="fl-todo-done-caret" aria-hidden="true">
                      {open ? '▾' : '▸'}
                    </span>
                    <span>{month.label}</span>
                    <span className="fl-archive-month-count">{month.count}</span>
                  </button>
                  {open
                    ? month.days.map((group) => (
                        <div className="fl-todo-done-day" key={group.day}>
                          <header className="fl-todo-done-day-head">
                            <span>{group.label}</span>
                            <span className="fl-todo-done-day-count">{group.items.length}</span>
                          </header>
                          {doneRows(group.items)}
                        </div>
                      ))
                    : null}
                </section>
              )
            })
          )}
        </div>
      </div>
    )
  }

  const projects = [...new Set(all.flatMap(t => t.project ? [t.project] : []))].sort()
  const tags = [...new Set(all.flatMap(t => t.tags ?? []))].sort()
  const today = new Date(todayKey + 'T12:00:00')
  const focusAdd = () => {
    if (globalSearch || ['done', 'stats', 'trash'].includes(mode)) switchView('today')
    requestAnimationFrame(() => draftInput.current?.focus())
  }
  return (
    <div className="fl-todo" data-mode={mode} onKeyDownCapture={guardComposition}>
      <div className="fl-todo-head">
        <div>
          <h2>{globalSearch ? '搜索任务' : taskViews[mode]} {mode === 'today' && <span className="fl-todo-head-star">★</span>}</h2>
          <p>{dueLabel(todayKey)} 星期{'日一二三四五六'[today.getDay()]} · 共 {active.length} 项未完成
            {mode === 'today' && ' · 逾期 ' + active.filter(t => t.due && t.due < todayKey).length + ' 项'}</p>
        </div>
        <div className="fl-task-tools">
          <button type="button" disabled={!canUndo} onClick={undo} title="Ctrl / ⌘ + Z">↶ 撤销</button>
          <button type="button" className="fl-todo-head-add" aria-label="新建任务" onClick={focusAdd}>＋</button>
        </div>
      </div>
      <nav className="fl-todo-modes" aria-label="任务视图">
        {(Object.keys(taskViews) as TaskView[]).map(key => <button key={key} type="button"
          aria-label={taskViews[key]} data-active={!globalSearch && mode === key} aria-pressed={!globalSearch && mode === key}
          onClick={() => switchView(key)}>{taskViews[key]}{counts[key] !== undefined && <small>{counts[key]}</small>}</button>)}
      </nav>
      <datalist id="task-projects">{projects.map(name => <option key={name} value={name} />)}</datalist>
      <div className="fl-task-tools">
        <input ref={search} type="search" aria-label="搜索任务" placeholder="搜索标题、备注、项目、标签" value={filter.query}
          onChange={e => setFilters({ query: e.target.value })} />
        {mode !== 'trash' && <>
          <button type="button" aria-pressed={globalSearch} onClick={() => {
            setGlobalSearch(!globalSearch); setPicked(null); setSelectedId(null); setFilters({ state: '' })
          }}>跨视图</button>
          <button type="button" aria-expanded={filterOpen} onClick={() => setFilterOpen(!filterOpen)}>筛选{filterActive ? ' ·' : ''}</button>
        </>}
        {onBatch && !['done','trash','stats','calendar'].includes(mode) && <button type="button" aria-pressed={!!picked}
          onClick={() => setPicked(picked ? null : [])}>{picked ? '退出多选' : '多选'}</button>}
        {filterActive && <button type="button" onClick={() => setFilters(emptyFilter)}>清空筛选</button>}
      </div>
      {filterOpen && <div className="fl-task-tools">
        <select aria-label="筛选优先级" value={filter.priority} onChange={e => setFilters({ priority: e.target.value })}>
          <option value="">全部优先级</option><option>P1</option><option>P2</option><option>P3</option><option value="none">无优先级</option>
        </select>
        <select aria-label="筛选项目" value={filter.project} onChange={e => setFilters({ project: e.target.value })}>
          <option value="">全部项目</option>{projects.map(p => <option key={p}>{p}</option>)}
        </select>
        <select aria-label="筛选标签" value={filter.tag} onChange={e => setFilters({ tag: e.target.value })}>
          <option value="">全部标签</option>{tags.map(t => <option key={t}>{t}</option>)}
        </select>
        <select aria-label="筛选日期" value={filter.date} onChange={e => setFilters({ date: e.target.value })}>
          <option value="">全部日期</option><option value="today">今天</option><option value="overdue">逾期</option><option value="none">无日期</option>
        </select>
        {globalSearch && <select aria-label="筛选状态" value={filter.state} onChange={e => setFilters({ state: e.target.value })}>
          <option value="">全部状态</option><option value="open">未完成</option><option value="done">已完成</option>
        </select>}
      </div>}
      {picked && <div className="fl-task-tools">
        已选 {picked.length}
        <button type="button" onClick={() => setPicked(visibleIds().filter(id => !findTodo(todos, id)?.completedAt))}>全选可见</button>
        <button type="button" disabled={!picked.length} onClick={() => bulk()}>批量完成</button>
        <label>改计划日 <input type="date" aria-label="批量改期" disabled={!picked.length} onChange={e => {
          if (e.target.value) bulk({ plan: e.target.value })
        }} /></label>
      </div>}
      {notice && <div className="fl-task-notice" role="status">{notice}
        <button type="button" className="fl-task-link" onClick={() => setNotice('')} aria-label="关闭提示">×</button></div>}
      {!['trash','stats','done'].includes(mode) && !globalSearch && <>
          <div className="fl-todo-add">
            <span className="fl-todo-add-icon" aria-hidden="true">
              ＋
            </span>
            <textarea ref={draftInput} rows={Math.min(6, draft.split('\n').length)} value={draft}
              placeholder="添加任务，试试「明天下午3点 开会 P1」" aria-label="添加任务"
              onChange={e => { setDraft(e.target.value); setNotice('') }}
              onKeyDown={e => {
                if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submitDraft() }
              }}
            />
            <button type="button" className="fl-task-create" onClick={submitDraft} disabled={!preview.length}>添加</button>
            {aiConfig !== undefined && onAddFields !== undefined ? (
              <button
                type="button"
                className="fl-todo-ai-toggle"
                title="把会议纪要粘贴给 AI,自动拆成任务"
                onClick={() => setAiOpen(true)}
              >
                ✨ AI 拆分
              </button>
            ) : null}
            {onAddFields ? (
              <button
                type="button"
                className="fl-todo-detail-toggle"
                aria-expanded={composeDetailOpen}
                aria-controls="fl-todo-compose-detail"
                onClick={() => setComposeDetailOpen((open) => !open)}
              >
                详情<span className="fl-todo-detail-caret" aria-hidden="true">{composeDetailOpen ? '▴' : '▾'}</span>
              </button>
            ) : null}
          </div>

          {onAddFields ? (
            <>
              <div className="fl-todo-quick" aria-label="快速设置">
                <div className="fl-todo-quick-set">
                  <button
                    type="button"
                    className="fl-todo-chip"
                    data-active={first.plan === todayKey ? 'true' : undefined}
                    onClick={() => toggleQuick({ plan: todayKey })}
                  >
                    今天
                  </button>
                  <button
                    type="button"
                    className="fl-todo-chip"
                    data-active={first.plan === tomorrowKey ? 'true' : undefined}
                    onClick={() => toggleQuick({ plan: tomorrowKey })}
                  >
                    明天
                  </button>
                </div>
                <span className="fl-todo-quick-sep" aria-hidden="true" />
                <div className="fl-todo-quick-set">
                  {(['P1', 'P2', 'P3'] as const).map((priority) => (
                    <button
                      key={priority}
                      type="button"
                      className="fl-todo-chip fl-todo-chip-p"
                      data-p={priority}
                      data-active={first.priority === priority ? 'true' : undefined}
                      onClick={() => toggleQuick({ priority })}
                    >
                      {priority}
                    </button>
                  ))}
                </div>
                <span className="fl-todo-quick-sep" aria-hidden="true" />
                <span className="fl-todo-compose-hint">{quickHint || 'Shift + Enter 换行添加多项'}</span>
              </div>
              {draft.trim() && <div className="fl-task-preview">
                <button type="button" className="fl-task-link" onClick={() => setSmart(!smart)}>{smart ? '取消识别，保留原文' : '恢复智能识别'}</button>
                {preview.map((p, i) => <span key={i}>{p.content} · {[p.plan, p.time, p.due && '截止 ' + p.due, p.priority,
                  p.repeat && repeatLabel(p.repeat)].filter(Boolean).join(' ') || '无日期'}</span>)}
              </div>}

              {composeDetailOpen ? (
                <div className="fl-todo-compose-detail" id="fl-todo-compose-detail">
                  <TaskFields value={first} today={todayKey} change={patch => setQuick(current => ({ ...current, ...patch }))} />
                  <AutoTextarea
                    value={quick.notes ?? ''}
                    minHeight={140}
                    placeholder="任务描述，支持与笔记相同的格式"
                    ariaLabel="新任务的描述"
                    onChange={(event) =>
                      setQuick((current) => ({ ...current, notes: event.target.value }))
                    }
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) submitDraft()
                      if (event.key === 'Escape') setComposeDetailOpen(false)
                    }}
                  />
                </div>
              ) : null}
            </>
          ) : null}
        </>}

      {globalSearch ? (filtered.length ? doneRows([...openTasks, ...completed]) : <div className="fl-todo-empty">没有匹配的任务</div>)
        : mode === 'stats' ? <TaskStats tasks={filtered} today={todayKey} />
        : mode === 'calendar' ? <TaskCalendar tasks={openTasks} today={todayKey} render={doneRows}
          selected={calendarDay} setSelected={setCalendarDay}
          move={(id, plan) => onUpdate?.(id, { plan })} />
        : mode === 'trash' ? <div>
          <p className="fl-todo-compose-hint">可按整组恢复。原父任务已移除时，会恢复到顶层。</p>
          {trash.length === 0 && <div className="fl-todo-empty">回收站是空的</div>}
          {trash.filter(t => flattenTodos([t]).some(e => matches(e.todo))).map(t => <div className="fl-task-trash" key={t.id}>
            <div><strong>{t.content}</strong><small>{t.removed && new Date(t.removed.at).toLocaleDateString()} · 共 {flattenTodos([t]).length} 项</small>
              {t.children && <details><summary>查看子任务</summary>{flattenTodos(t.children).map(e => <p key={e.todo.id}>{e.todo.content}</p>)}</details>}
            </div>
            <button type="button" onClick={() => onBatch?.({ type: 'restore', id: t.id })}>恢复</button>
            <button type="button" onClick={() => {
              if (window.confirm('永久删除「' + t.content + '」及所有子任务？此操作无法撤销，并会清空撤销记录。'))
                onBatch?.({ type: 'purge', id: t.id })
            }}>永久删除</button>
          </div>)}
        </div>
        : mode === 'quadrant' ? <>
          <p className="fl-todo-compose-hint">P1、P2 为重要，三天内计划或截止为紧急。拖动任务可更改象限。</p>
          <div className="fl-quadrants">
            {QUADRANTS.map(quad => {
              const items = openTasks.filter(t => todoQuadrant(t, today) === quad.key)
              return <section key={quad.key} className="fl-quad" data-quad={quad.key}
                onDragOver={e => { if (dragId) e.preventDefault() }}
                onDrop={e => {
                  e.preventDefault()
                  const task = dragId && findTodo(todos, dragId)
                  endDrag()
                  if (!task || todoQuadrant(task, today) === quad.key) return
                  const patch = quadrantPatch(task, quad.key, todayKey)
                  if (patch.due && !window.confirm('移入此象限需将截止日从 ' + task.due + ' 改为 ' + patch.due + '，确认修改？')) return
                  onUpdate?.(task.id, patch)
                }}>
                <header className="fl-quad-head">
                  <span className="fl-quad-title">{quad.label}</span><span className="fl-quad-hint">{quad.hint}</span>
                  <span className="fl-quad-count">{items.length}</span>
                </header>
                {items.length ? <div className="fl-quad-list">{doneRows(items)}</div> : <div className="fl-quad-empty">暂无任务</div>}
              </section>
            })}
          </div>
        </> : mode === 'done' ? <>
          {!completed.length && <div className="fl-todo-empty">没有已完成的任务</div>}
          {completed.length > 0 ? (
            <div className="fl-todo-done">
              <div className="fl-todo-done-head">
                <button
                  type="button"
                  className="fl-todo-done-toggle"
                  aria-expanded={showCompleted}
                  onClick={() => setShowCompleted((open) => !open)}
                >
                  <span className="fl-todo-done-caret" aria-hidden="true">
                    {showCompleted ? '▾' : '▸'}
                  </span>
                  已完成 {completed.length}
                </button>
                <span className="fl-todo-done-actions">
                  {archivedCount > 0 ? (
                    <button type="button" className="fl-todo-archive-link" onClick={openArchive}>
                      查看归档 {archivedCount} →
                    </button>
                  ) : null}
                  {onClearCompleted !== undefined ? (
                    <button
                      type="button"
                      className="fl-todo-clear"
                      disabled={filterActive} onClick={clearDone}
                      title="含归档，移到回收站"
                    >
                      清除已完成
                    </button>
                  ) : null}
                </span>
              </div>
              {showCompleted && <>{recent.map(doneDay)}{filterActive && archived.map(doneDay)}</>}
            </div>
          ) : null}

        </> : <>
          {!visibleSections.length && <div className="fl-todo-empty">{filterActive ? '没有匹配的任务' :
            mode === 'today' ? '今天的安排已清空，可以去收集箱挑选任务。' : '这里还没有任务'}</div>}
          {visibleSections.map(section => <div className="fl-todo-section" key={section.label}>
            <div className="fl-todo-section-head">
              <span className="fl-todo-section-dot" data-tone={section.label === '逾期' ? 'overdue' : 'today'} />
              {section.label}
              <span className="fl-todo-section-count">{tree ? active.length : section.items.length}</span>
            </div>
            {doneRows(section.items)}
          </div>)}
        </>}
      <div className="fl-todo-hints">
        ↑↓ 选择 · Enter 编辑 · x 完成 · s 子任务 · d 详情 · 1/2/3 优先级 · Ctrl/⌘ + F 搜索 · Ctrl/⌘ + D 复制
        {tree && ' · Tab 缩进 · 拖到中间设为子任务，上下边缘排序'}
      </div>

      {aiOpen ? (
        <AiSplitDialog
          aiConfig={aiConfig}
          onAddFields={onAddFields}
          onBatch={onBatch}
          onOpenSettings={onOpenSettings}
          onClose={() => setAiOpen(false)}
        />
      ) : null}
    </div>
  )
}
