import { moveBranch, outlineIndex, outlineItem, writeOutline } from './outline.ts'
import type { OutlineMove, OutlineRow } from './outline.ts'

/** Keep subtrees atomic, even when the range also includes descendants. */
export function selectedBranches(rows: readonly OutlineRow[], ids: ReadonlySet<number>) {
  const index = outlineIndex(rows)
  const roots: number[] = []
  const all: OutlineRow[] = []
  for (let i = 0; i < rows.length; i++) {
    if (!ids.has(rows[i]!.id)) continue
    roots.push(i)
    all.push(...rows.slice(i, index[i]!.end))
    i = index[i]!.end - 1
  }
  return { roots, all, siblings: roots.every((i) => index[i]!.parent === index[roots[0]!]!.parent) }
}

export function branchMarkdown(rows: readonly OutlineRow[]) {
  const base = Math.min(...rows.map((r) => r.indent.length))
  return writeOutline({ before: [], after: [], rows: rows.map((r) => ({ ...r, indent: r.indent.slice(base) })) })
}

export function moveBranches(rows: readonly OutlineRow[], ids: ReadonlySet<number>, target: number, where: OutlineMove) {
  const { roots, siblings, all } = selectedBranches(rows, ids)
  const dest = rows[target]
  if (!siblings || !roots.length || !dest || all.includes(dest)) return null
  // Re-evaluate offsets after each move. If any placement fails, discard the whole operation.
  let next = rows.slice()
  if (where === 'after') roots.reverse()
  for (const start of roots) {
    const updated = moveBranch(next, next.findIndex((r) => r.id === rows[start]!.id),
      next.findIndex((r) => r.id === dest.id), where)
    if (!updated) return null
    next = updated
  }
  return next
}

export function addChild(rows: readonly OutlineRow[], at: number, id: number) {
  const parent = rows[at]
  if (!parent || parent.kind === 'block') return null
  const index = outlineIndex(rows)
  const next = rows.slice()
  if (parent.kind === 'text') next[at] = { ...parent, kind: 'list', lead: '- ' }
  const first = rows[at + 1]
  const indent = parent.kind === 'heading' ? ''
    : first?.kind === 'list' && index[at + 1]!.parent === at ? first.indent : parent.indent + '  '
  // Insert before child headings. A bullet following a subheading belongs to it.
  let insert = at + 1
  while (insert < index[at]!.end && rows[insert]!.kind !== 'heading') insert = index[insert]!.end
  next.splice(insert, 0, outlineItem(id, '', indent))
  return next
}
