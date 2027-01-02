import type { LiveRow } from './markdown-live.ts'

export interface PreviewPage { content: string; firstLine: number }

/** Only an actual empty live row can end a page. A fence, hard break,
 * gallery, list, table or quote may occupy several physical lines.
 * Footnote numbering and fragment targets need a document-wide scope. */
export function previewPages(value: string, rows: readonly LiveRow[]): PreviewPage[] {
  if (rows.length < 160 || value.includes('](#') || value.includes('[^') && value.includes(']:')) {
    return [{ content: value, firstLine: 0 }]
  }
  const pages: PreviewPage[] = []
  let start = 0
  for (let i = 47; i + 1 < rows.length; i++) {
    if (rows[i]!.source !== '') continue
    const first = rows[start]!
    pages.push({ firstLine: first.line, content: value.slice(first.start, rows[i]!.start) })
    start = i + 1
    i += 47
  }
  const last = rows[start]!
  pages.push({ firstLine: last.line, content: value.slice(last.start) })
  return pages
}
