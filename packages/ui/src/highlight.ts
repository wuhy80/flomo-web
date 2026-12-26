import { createLowlight, common } from 'lowlight'
import powershell from 'highlight.js/lib/languages/powershell'

const syntax = createLowlight({ ...common, powershell })
const detect = ['javascript', 'typescript', 'python', 'bash', 'sql', 'json', 'xml', 'css', 'java', 'go', 'yaml']

/** Produce a text tree, never HTML. Be conservative with unlabeled prose and
 * cap automatic detection, which parses the snippet once for each language. */
export function highlight(code: string, info: string) {
  const language = info.trim().split(/\s+/)[0]!.toLowerCase()
  if (!code.trim() || code.length > 50000 || (!language && code.length > 6000)) return null
  if (language && !syntax.registered(language)) return null
  const tree = language ? syntax.highlight(language, code) : syntax.highlightAuto(code, { subset: detect })
  if (!language && (tree.data?.relevance ?? 0) < 3) return null
  return tree
}
