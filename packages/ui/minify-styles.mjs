/**
 * Minify the stylesheet and its imported style modules at build time.
 *
 * The stylesheet ships as a template literal inside a TypeScript module — a
 * deliberate choice documented in docs/ARCHITECTURE.md — and that means the CSS
 * minifier never sees it: whatever sits in the literal is what every visitor
 * downloads, comments, indentation and all. About 40 KB of the 164 KB was
 * neither.
 *
 * This reads the literal the way `styles.test.ts` does, runs esbuild's CSS
 * minifier over it — the same one Vite runs on every real `.css` file — and
 * writes the result back into the module as a plain string literal. Only the
 * production builds call it. The source file is never touched, so it stays
 * readable and the stylesheet tests keep reading the CSS as they always have.
 *
 * Anything unexpected — a marker missing, an interpolation, a literal this
 * helper cannot read as text — leaves the module exactly as it was. A build
 * must not fail over an optimisation.
 *
 * @module minify-styles
 */

const sheet = /^export const [A-Z][A-Z_]*_CSS = `/m

/**
 * The module source with its stylesheet minified.
 * @param {string} source - the text of `styles.ts`.
 * @param {(css: string) => Promise<string>} minify - CSS in, minified CSS out.
 * @returns {Promise<string>} the module source, changed or not.
 */
export async function minifyStyles(source, minify) {
  const opener = sheet.exec(source)
  if (!opener) return source
  const start = opener.index + opener[0].length
  const end = source.indexOf('\n`', start)
  if (end < 0) return source
  const literal = source.slice(start, end)
  // An interpolation is code, not CSS. It would have to be evaluated to be
  // minified, and that is not this helper's job. The stylesheet test pins
  // that there is none, so this is a guard, not a path.
  if (literal.includes('${') || literal.includes('`')) return source
  // Evaluated as the template literal it is, so escape sequences come out the
  // way the browser would read them rather than the way the file spells them.
  const css = new Function(`return \`${literal}\``)()
  const minified = await minify(css)
  if (typeof minified !== 'string' || minified.length === 0) return source
  // JSON escaping is exactly the escaping a JavaScript string literal needs.
  return source.slice(0, start - 1) + JSON.stringify(minified) + source.slice(end + 2)
}

/**
 * esbuild's CSS minifier as the `minify` {@link minifyStyles} takes.
 * @param {import('esbuild')} esbuild - the esbuild the caller already builds with.
 * @returns {(css: string) => Promise<string>} the minifier.
 */
export function cssMinifier(esbuild) {
  return async (css) => {
    const result = await esbuild.build({
      stdin: { contents: css, loader: 'css' },
      write: false,
      minify: true,
      // No target on purpose: the stylesheet is written for the browsers the
      // app already requires, and nothing here should be lowered for older ones.
      logLevel: 'silent',
    })
    return result.outputFiles[0].text
  }
}
