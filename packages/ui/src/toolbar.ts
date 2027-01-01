/** Stored by stable names so a new tool can be appended to older preferences. */
export const toolbarLabels = {
  format: '文字格式', task: '任务清单', image: '添加图片', tag: '插入标签', undo: '撤销输入', redo: '重做输入',
  ul: '无序列表', ol: '有序列表', outdent: '减少缩进', indent: '增加缩进', mention: '引用 MEMO', table: '表格',
}
export type ToolbarTool = keyof typeof toolbarLabels
export const toolbarPreference = 'markdown-toolbar'
export const defaultTools = Object.keys(toolbarLabels) as ToolbarTool[]

export function toolbarOrder(stored: unknown): ToolbarTool[] {
  if (!Array.isArray(stored)) return defaultTools
  const known = stored.filter((id): id is ToolbarTool => defaultTools.includes(id))
  return [...new Set([...known, ...defaultTools])]
}

/** Leave one slot for overflow, accounting for the 2px gap between buttons. */
export function directTools(width: number, count: number, size = 44): number {
  const fits = Math.max(1, Math.floor((width + 2) / (size + 2)))
  return fits >= count ? count : Math.max(0, fits - 1)
}

/** Balance a second row instead of leaving one tool alone in a wide panel. */
export function menuWidth(available: number, count: number, size: number) {
  const slots = Math.max(1, Math.floor((available - 8) / (size + 2)))
  const rows = Math.max(1, Math.ceil(count / slots))
  const columns = Math.ceil(count / rows)
  return Math.max(0, Math.min(available, columns * (size + 2) + 8))
}

/** Align the menu with its button and keep both axes inside the visual
 * viewport even when the keyboard moves the page above the layout viewport. */
export function menuPosition(
  anchor: Pick<DOMRect, 'left' | 'right' | 'top' | 'bottom'>,
  menu: Pick<DOMRect, 'width' | 'height'>,
  viewport: { top: number; left: number; width: number; height: number },
) {
  const margin = 8
  const minX = viewport.left + margin
  const maxX = viewport.left + viewport.width - margin - menu.width
  const above = anchor.top - viewport.top - margin * 2
  const below = viewport.top + viewport.height - anchor.bottom - margin * 2
  const up = above >= menu.height || above > below
  const maxHeight = Math.max(0, up ? above : below)
  return {
    left: Math.max(minX, Math.min(maxX, (anchor.left + anchor.right - menu.width) / 2)),
    top: up ? anchor.top - margin - Math.min(menu.height, maxHeight) : anchor.bottom + margin,
    maxHeight,
  }
}
