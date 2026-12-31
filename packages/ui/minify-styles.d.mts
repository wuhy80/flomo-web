/** Types for `minify-styles.mjs`, which the TypeScript build configs import. */

export function minifyStyles(
  source: string,
  minify: (css: string) => Promise<string>,
): Promise<string>

export function cssMinifier(esbuild: {
  build(options: unknown): Promise<{ outputFiles?: { text: string }[] }>
}): (css: string) => Promise<string>
