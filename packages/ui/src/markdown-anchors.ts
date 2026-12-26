/** Local fragment links share neither the page's router hash nor another
 * memo's headings. Preserve the first occurrence of a repeated title. */
export function headingTargets<T>() {
  const exact = new Map<string, T>()
  const slugs = new Map<string, T>()
  const slug = (text: string) => text.trim().toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M}\s_-]/gu, '').replace(/\s+/g, '-')
  return {
    add(title: string, target: T) {
      if (!exact.has(title)) exact.set(title, target)
      const key = slug(title)
      if (key && !slugs.has(key)) slugs.set(key, target)
    },
    find(fragment: string) {
      if (!fragment.startsWith('#') || fragment.length === 1) return
      let title = fragment.slice(1)
      try { title = decodeURIComponent(title) } catch { /* A literal percent sign is valid in a heading. */ }
      return exact.get(title) ?? slugs.get(slug(title))
    },
  }
}
