/**
 * The one tokenizer for inline markup.
 *
 * Both `#tags` and `[[links]]` are written inside the memo body rather than in
 * separate fields, so something has to walk the text and decide what each run
 * is. That something lives here, and *only* here: the tag index, the link
 * resolver and the renderer all read the same token stream, which is what makes
 * it structurally impossible for what the UI highlights to disagree with what
 * the index stored.
 *
 * Alongside the flomo marks, the inline half of Markdown is recognised —
 * `**bold**`, `*italic*`, `_italic_`, `~~strike~~`, `` `code` ``,
 * `[text](url)`, `![alt](url)` and bare URLs — with the same positional
 * matcher. Container marks (bold, italic, strike, link text) carry their
 * inner runs as `children`, so a nested tag or link renders and indexes
 * exactly like the flat case.
 *
 * @module @flomo/core/inline
 */

// Also used by the table splitter: a vertical bar in $|x|$ belongs to
// the formula. A space just inside a delimiter or a following digit
// keeps prices like "$5 and $10" out of the math renderer.
export const INLINE_MATH = /(?<!\$)\$((?!\s)(?:[^$\\\n]|\\[^\n])+(?<!\s))\$(?![\d$])/
export const FOOTNOTE_REFERENCE = /\[\^([^\s\[\]]{1,80})\]/

/** Complete, single-line code spans, including both runs of backticks.
 * Pair runs of exactly the same length. Looking up the next run in advance
 * avoids rescanning the line for every unmatched opener. */
export function inlineCodeSpans(text: string): Array<[number, number]> {
  const spans: Array<[number, number]> = []
  if (!text.includes('`')) return spans
  const runs = Array.from(text.matchAll(/`+|\n/g))
  const next = new Map<number, number>()
  const closers: number[] = []
  for (let i = runs.length - 1; i >= 0; i--) {
    const run = runs[i]![0]
    if (run === '\n') {
      next.clear()
      continue
    }
    closers[i] = next.get(run.length) ?? -1
    next.set(run.length, i)
  }
  for (let i = 0; i < runs.length; i++) {
    const close = closers[i]
    if (close === undefined || close < 0) continue
    const start = runs[i]!.index!
    let before = start
    while (text[before - 1] === '\\') before--
    if ((start - before) % 2) continue
    spans.push([start, runs[close]!.index! + runs[close]![0].length])
    i = close
  }
  return spans
}

/**
 * The combined matcher.
 *
 * Alternation order is priority: image before link (the `!` prefix), strong
 * before italic (both start with `*`), and the bare URL last but one so a
 * `#fragment` inside an address is consumed as part of it rather than indexed
 * as a tag.
 *
 * Built fresh per call rather than shared, so no code path can be affected by a
 * `lastIndex` another one left behind.
 * @returns the pattern.
 */
function inlinePattern(masked: boolean): RegExp {
  // Disjoint alternatives keep backtracking bounded on an unfinished link.
  // The final ')' belongs to the Markdown, balanced pairs belong to the URL.
  const pair = '\\((?:[^()\\s]|\\((?:[^()\\s]|\\([^()\\s]*\\))*\\))*\\)'
  const web = 'https?://(?:[^()\\s]|' + pair + ')+'
  // The hash in a local destination is part of the link, never a memo tag.
  const fragment = '(?:[^()\\s#:]|' + pair + ')*#(?:[^()\\s]|' + pair + ')+'
  return new RegExp(
    [
      '\\[\\[([^[\\]\\n]+)\\]\\]',
      '@\\[([^\\]@\\s]+)\\]',
      '<u>([^<\\n]+)</u>',
      // An image target is either a web URL or a vault media ref — the
      // `YYYY-MM-DD/name.jpg` shape the composer writes after an upload. The
      // extension is part of the pattern so `![a](见下文)` stays prose.
      '!\\[([^\\]\\n]*)\\]\\((' + web + '|[\\w./-]+\\.(?:jpe?g|png|gif|webp|avif|bmp))\\)(?:\\{width=[1-9]\\d{0,3}\\})?',
      '(?<!!)\\[([^\\]\\n]+)\\]\\((' + web + '|' + fragment + ')\\)',
      '(\\*\\*)',
      '~~((?:[^~\\n]|~(?!~))+)~~',
      '==([^=\\n]+)==',
      '(`+)',
      '(?<![\\w\\\\])_([^_\\n]+)_(?!\\w)',
      '(\\*)',
      // Typing up to an image in an outline must not absorb its opening '!'.
      '(https?://(?:(?!!\\[)[^\\s`<>()\\[\\]{}"\'，。！？；：、…（）【】《》]|' + pair + ')+)',
      '#((?:(?!!\\[|\\[\\^)[^\\s#`])+)',
      // Consume the slash together with the escaped ASCII punctuation, before
      // another match can see it as the beginning of a tag, link or mark.
      '\\\\([!-/:-@\\x5b-\\x60{-~])',
      INLINE_MATH.source,
      FOOTNOTE_REFERENCE.source,
      // Keep scientific notation separate from strike, footnotes and block IDs.
      /(?<![\[^])\^([^\s^\[\]\\#]+)\^(?!\^)/.source,
      /(?<!~)~([^\s~\[\]\\#]+)~(?!~)/.source,
    ].join('|'),
    masked ? 'dgu' : 'gu',
  )
}

/** Pair asterisks from the inside out. A run of three can close both a
 * single and a double delimiter in either order. Skip escaped stars and
 * mathematical expressions. Code contents have already been hidden. */
function emphasisPairs(text: string) {
  const pairs = new Map<number, { width: number; end: number }>()
  if (!text.includes('*')) return pairs
  const open: Array<{ at: number; count: number }> = []
  const marks = new RegExp(INLINE_MATH.source + '|\\\\[^\\n]|\\*+|\\n', 'g')
  let mark: RegExpExecArray | null
  while ((mark = marks.exec(text))) {
    if (mark[0] === '\n') open.length = 0
    if (mark[0][0] !== '*') continue
    let at = mark.index
    let count = mark[0].length
    const canOpen = marks.lastIndex < text.length && !/\s/.test(text[marks.lastIndex]!)
    if (at && !/\s/.test(text[at - 1]!)) {
      while (count && open.length) {
        const prev = open.at(-1)!
        // In *a**b**c* the double marker starts the nested bold run.
        if (count + prev.count === 3 && canOpen) break
        const width = Math.min(2, count, prev.count)
        prev.count -= width
        at += width
        count -= width
        pairs.set(prev.at + prev.count, { width, end: at })
        if (!prev.count) open.pop()
      }
    }
    // Bound recursion on deeply nested or unfinished markup.
    if (canOpen && count && count <= 3 && open.length < 16) open.push({ at, count })
  }
  return pairs
}

/** Hide code contents from all other delimiters, keeping both sets of ticks
 * and UTF-16 positions intact. Even a closing "==" inside code is literal. */
function maskCode(text: string, code: Map<number, number>) {
  let masked = ''
  let cursor = 0
  for (const [start, end] of code) {
    let body = start + 1
    while (text[body] === '`') body++
    const close = end - (body - start)
    masked += text.slice(cursor, body) + 'x'.repeat(close - body)
    cursor = close
  }
  return masked + text.slice(cursor)
}

/** Resolve variable-width delimiters before handing a match to either the
 * tokenizer or the source-range walker. Keep all offsets in the original text. */
function* inlineMatches(text: string) {
  const code = new Map(inlineCodeSpans(text))
  const source = code.size ? maskCode(text, code) : text
  const emphasis = emphasisPairs(source)
  const pattern = inlinePattern(code.size > 0)
  let match: RegExpExecArray | null
  while ((match = pattern.exec(source))) {
    const start = match.index
    if (match[11] !== undefined) {
      const end = code.get(start)
      if (end === undefined) continue
      const width = match[0].length
      match[11] = text.slice(start + width, end - width)
      match[0] = text.slice(start, end)
      pattern.lastIndex = end
    } else if (match[8] !== undefined || match[13] !== undefined) {
      const pair = emphasis.get(start)
      if (!pair) {
        if (emphasis.has(start + 1)) pattern.lastIndex = start + 1
        continue
      }
      if (pair.width === 1) delete match[8]
      match[pair.width === 2 ? 8 : 13] = text.slice(start + pair.width, pair.end - pair.width)
      match[0] = text.slice(start, pair.end)
      pattern.lastIndex = pair.end
    } else if (match.indices && match[0].includes('`')) {
      // A surrounding mark or link must receive its original inner source.
      for (const [i, range] of match.indices.entries()) {
        if (range) match[i] = text.slice(...range)
      }
    }
    yield match
  }
}

/**
 * Punctuation that terminates a tag when it directly abuts one. Without this,
 * `今天读了 #深度工作。` would yield the tag `深度工作。`.
 */
const TRAILING_PUNCTUATION = /[，。！？；：、,.!?;:)\]）】》"'”’…]+$/u

/**
 * ASCII punctuation that ends a bare URL. Only these are trimmed from the
 * match — a domain like `pypi.io` keeps its dot, while `看 https://x.com/a。`
 * keeps its full stop out of the address.
 */
const URL_TRAILING = /[.,;:!?]+$/

/** A run of body text, or one of the inline marks. */
export interface InlineToken {
  type:
    | 'text'
    | 'tag'
    /** A `[[wikilink]]` to another note. */
    | 'link'
    /** An `@[id]` reference to a specific memo (批注/引用). */
    | 'memoref'
    | 'strong'
    | 'em'
    | 'strike'
    | 'sup'
    | 'sub'
    /** `<u>underline</u>`, from the composer's format menu. */
    | 'underline'
    /** `==highlight==`, from the composer's format menu. */
    | 'mark'
    | 'code'
    | 'math'
    | 'footnote'
    /** A `[text](url)` Markdown link. */
    | 'mdlink'
    /** An `![alt](url)` image. */
    | 'image'
    /** A bare URL, autolinked. */
    | 'url'
  /** For `text`, the literal run; otherwise the content without its markup. */
  value: string
  /** Exact spelling for escapes, padded links and variable-width code spans. */
  raw?: string
  /** Visible wikilink label. The value remains the navigation target. */
  alias?: string
  /** The target of an `mdlink` or `image`. Renderers must still vet the scheme. */
  url?: string
  /** Optional display width in CSS pixels. The media reference stays unchanged. */
  width?: number
  /** Inner tokens of a container mark, so nesting renders and indexes uniformly. */
  children?: InlineToken[]
}

/**
 * The inner tokens of a container mark, or undefined when the content is plain.
 *
 * Populated lazily so the overwhelming case — emphasis around plain words —
 * stays a flat token with no children to walk or render.
 * @param value - the container's inner text.
 * @returns the inner tokens when they contain a mark, else undefined.
 */
function innerTokens(value: string): InlineToken[] | undefined {
  const tokens = tokenizeInline(value)
  return tokens.length === 1 && tokens[0]?.type === 'text' && !tokens[0].raw ? undefined : tokens
}

/**
 * The `children` field for a container: present only when the inner run
 * actually contains a mark, so a plain-word emphasis stays keyless.
 */
function childrenField(value: string): { children?: InlineToken[] } {
  const children = innerTokens(value)
  return children === undefined ? {} : { children }
}

/**
 * Split a memo body into text and inline marks.
 *
 * The tokens cover the entire input, so a renderer can concatenate them and get
 * the original body back. A malformed marker such as `[[   ]]` is left inside
 * the surrounding text rather than dropped, since silently eating the user's
 * characters would be worse than showing them.
 *
 * Every mark is recognised here rather than by the renderer for the same reason
 * tags and links are: one pattern means the highlighter, the tag index and the
 * link resolver can never disagree about what a run of text is.
 * @param content - the raw body.
 * @returns the alternating tokens.
 */
export function tokenizeInline(content: string): InlineToken[] {
  const tokens: InlineToken[] = []
  let cursor = 0

  for (const match of inlineMatches(content)) {
    const start = match.index ?? 0
    if (start < cursor) continue

    const [wikilink, memoref, underline, imageAlt, imageUrl, mdText, mdUrl, strong, strike, mark, code, emUnder, emStar, url, tag, escaped, math, footnote, sup, sub] =
      match.slice(1)

    let token: InlineToken | null = null

    if (wikilink !== undefined) {
      const pipe = wikilink.indexOf('|')
      const value = (pipe < 0 ? wikilink : wikilink.slice(0, pipe)).trim()
      const alias = pipe < 0 ? '' : wikilink.slice(pipe + 1).trim()
      token = { type: 'link', value, ...(alias && { alias }) }
      if (markupOf(token) !== match[0]) token.raw = match[0]
    } else if (escaped !== undefined) {
      token = { type: 'text', value: escaped, raw: match[0] }
    } else if (math !== undefined) {
      token = { type: 'math', value: math }
    } else if (footnote !== undefined) {
      token = { type: 'footnote', value: footnote }
    } else if (sup !== undefined || sub !== undefined) {
      const value = sup ?? sub!
      token = { type: sup !== undefined ? 'sup' : 'sub', value, ...childrenField(value) }
    } else if (memoref !== undefined) {
      token = { type: 'memoref', value: memoref }
    } else if (underline !== undefined) {
      token = { type: 'underline', value: underline, ...childrenField(underline) }
    } else if (imageUrl !== undefined) {
      const width = /\{width=(\d+)\}$/.exec(match[0])
      token = { type: 'image', value: imageAlt ?? '', url: imageUrl, ...(width && { width: Number(width[1]) }) }
    } else if (mdUrl !== undefined) {
      const text = mdText ?? ''
      token = { type: 'mdlink', value: text, url: mdUrl, ...childrenField(text) }
    } else if (strong !== undefined) {
      token = { type: 'strong', value: strong, ...childrenField(strong) }
    } else if (strike !== undefined) {
      token = { type: 'strike', value: strike, ...childrenField(strike) }
    } else if (mark !== undefined) {
      token = { type: 'mark', value: mark, ...childrenField(mark) }
    } else if (code !== undefined) {
      const padded = code.startsWith(' ') && code.endsWith(' ') && /[^ ]/.test(code)
      token = { type: 'code', value: padded ? code.slice(1, -1) : code }
      if (padded || match[0].startsWith('``')) token.raw = match[0]
    } else if (emUnder !== undefined) {
      token = { type: 'em', value: emUnder, ...childrenField(emUnder) }
    } else if (emStar !== undefined) {
      token = { type: 'em', value: emStar, ...childrenField(emStar) }
    } else if (url !== undefined) {
      const address = url.replace(URL_TRAILING, '')
      if (address.length > 0) token = { type: 'url', value: address }
    } else if (tag !== undefined) {
      const value = tag.replace(TRAILING_PUNCTUATION, '')
      // Only the tag itself is consumed: trailing punctuation stays in the text,
      // so `#深度工作。` keeps its full stop.
      if (value.length > 0) token = { type: 'tag', value }
    }

    if (token === null) continue
    // A marker with no body (`[[ ]]`) stays in the text instead of vanishing.
    if (token.value.length === 0 && token.url === undefined) continue

    if (start > cursor) tokens.push({ type: 'text', value: content.slice(cursor, start) })
    tokens.push(token)
    cursor =
      token.type === 'tag'
        ? start + 1 + token.value.length
        : token.type === 'url'
          ? start + token.value.length
          : start + match[0].length
  }

  if (cursor < content.length) tokens.push({ type: 'text', value: content.slice(cursor) })
  return tokens
}

/** Preserve raw links, code, dates and references when replacing text in bulk.
 * Use match offsets directly, since serializing a token can normalize its markup. */
export function protectedInlineSpans(text: string, offset = 0, imagesOnly = false): Array<[number, number]> {
  const spans: Array<[number, number]> = []
  for (const match of inlineMatches(text)) {
    const start = offset + match.index!
    const end = start + match[0].length
    const tag = match[15]
    if (tag !== undefined) {
      if (!imagesOnly && tag.startsWith('日记/')) spans.push([start, start + 1 + tag.replace(TRAILING_PUNCTUATION, '').length])
    } else if (match[1] !== undefined || match[2] !== undefined || match[5] !== undefined ||
               match[7] !== undefined || match[11] !== undefined || match[14] !== undefined ||
               match[17] !== undefined || match[18] !== undefined) {
      if (!imagesOnly || match[5] !== undefined) spans.push([start, end])
    } else {
      const inner = match[3] ?? match[8] ?? match[9] ?? match[10] ?? match[12] ?? match[13] ?? match[19] ?? match[20]
      const lead = match[3] !== undefined ? 3 : match[12] !== undefined || match[13] !== undefined || match[19] !== undefined || match[20] !== undefined ? 1 : 2
      if (inner) spans.push(...protectedInlineSpans(inner, start + lead, imagesOnly))
    }
  }
  return spans
}

/** The source ranges of actual inline images, excluding literal examples in code. */
export function imageSpans(text: string) {
  return protectedInlineSpans(text, 0, true)
}

/**
 * The source text a token was written as.
 *
 * Used by callers that need the original markup back — a renderer that only
 * understands some marks, or a prose test that must not see any of them.
 * Container marks rebuild their children, so nesting round-trips.
 * @param token - the token.
 * @returns the literal source, or `null` for plain text.
 */
export function markupOf(token: InlineToken): string | null {
  if (token.raw !== undefined) return token.raw
  const inner = (value: string, children?: InlineToken[]): string =>
    children === undefined ? value : children.map((child) => markupOf(child) ?? child.value).join('')

  switch (token.type) {
    case 'text':
      return null
    case 'tag':
      return `#${token.value}`
    case 'link':
      return '[[' + token.value + (token.alias ? '|' + token.alias : '') + ']]'
    case 'math':
      return '$' + token.value + '$'
    case 'footnote':
      return '[^' + token.value + ']'
    case 'memoref':
      return `@[${token.value}]`
    case 'strong':
      return `**${inner(token.value, token.children)}**`
    case 'em':
      return `*${inner(token.value, token.children)}*`
    case 'strike':
      return `~~${inner(token.value, token.children)}~~`
    case 'sup':
      return '^' + token.value + '^'
    case 'sub':
      return '~' + token.value + '~'
    case 'underline':
      return `<u>${inner(token.value, token.children)}</u>`
    case 'mark':
      return `==${inner(token.value, token.children)}==`
    case 'code':
      return `\`${token.value}\``
    case 'mdlink':
      return `[${inner(token.value, token.children)}](${token.url})`
    case 'image':
      return `![${token.value}](${token.url})` + (token.width ? `{width=${token.width}}` : '')
    case 'url':
      return token.value
  }
}

/**
 * Every token in a stream, depth-first.
 *
 * Consumers that index content — the tag extractor, the link resolver — walk
 * this, so a `#tag` inside a bold run or an emphasis inside link text is
 * indexed exactly like its flat counterpart.
 * @param tokens - the top-level tokens.
 * @returns the tokens with every nested run inlined after its container.
 */
export function flattenTokens(tokens: readonly InlineToken[]): InlineToken[] {
  const out: InlineToken[] = []
  for (const token of tokens) {
    out.push(token)
    if (token.children !== undefined) out.push(...flattenTokens(token.children))
  }
  return out
}
