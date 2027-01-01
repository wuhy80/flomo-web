/** Grid addresses are zero-based internally, including the header at row 0. */
export interface Cell { row: number; column: number }
export interface Region { top: number; bottom: number; left: number; right: number }

export function bounds(a: Cell, b: Cell): Region {
  return {
    top: Math.min(a.row, b.row), bottom: Math.max(a.row, b.row),
    left: Math.min(a.column, b.column), right: Math.max(a.column, b.column),
  }
}

export function letter(column: number): string {
  let name = ''
  for (let i = column + 1; i > 0; i = Math.floor((i - 1) / 26)) name = String.fromCharCode(65 + (i - 1) % 26) + name
  return name
}

export function address({ top, bottom, left, right }: Region) {
  const start = letter(left) + (top + 1)
  return top === bottom && left === right ? start : start + ':' + letter(right) + (bottom + 1)
}

function reference(value: string) {
  const match = /^([A-Z]{1,4})([1-9]\d{0,6})$/.exec(value.trim().toUpperCase())
  if (!match) return
  let n = 0
  for (const ch of match[1]!) n = n * 26 + ch.charCodeAt(0) - 64
  return { row: Number(match[2]) - 1, column: n - 1 }
}

/** Deliberately only whole-cell aggregates. Prose, code, unknown functions and
 * invalid formulas stay literal. No JavaScript or spreadsheet expressions. */
function parseFormula(value: string) {
  if (!value.trimStart().startsWith('=') || value.length > 4096) return
  const match = /^=(SUM|COUNT|MIN|MAX|AVERAGE)\s*\(([^()]+)\)$/i.exec(value.trim())
  if (!match) return
  const regions: Region[] = []
  for (const arg of match[2]!.split(',')) {
    const parts = arg.split(':')
    const start = reference(parts[0]!)
    const end = parts.length === 1 ? start : reference(parts[1]!)
    if (parts.length > 2 || !start || !end) return
    regions.push(bounds(start, end))
  }
  return { name: match[1]!.toUpperCase(), regions }
}

export function hasFormula(rows: readonly (readonly string[])[]) {
  return rows.some(row => row.some(cell => parseFormula(cell) !== undefined))
}

export function numeric(source: string) {
  const s = source.trim()
  if (!/^[+-]?(?:(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(s)) return undefined
  const value = Number(s.replaceAll(',', ''))
  if (Number.isFinite(value)) return value
  return undefined
}

/** Compute a separate display matrix. Cells being edited and saved always use
 * the input matrix. Clip to real bounds before walking a range like A2:A999999. */
export function tableResults(head: readonly string[], rows: readonly (readonly string[])[]): string[][] {
  const cache = new Map<number, number | string>()
  const visiting = new Set<number>()
  // Bound work on a note with many overlapping aggregates or long chains.
  let budget = 250000
  function resolve(row: number, column: number): number | string | undefined {
    const raw = (row ? rows[row - 1] : head)?.[column] ?? ''
    if (!row || !raw.trimStart().startsWith('=')) return numeric(raw)
    const id = row * head.length + column
    if (visiting.has(id)) return '#循环!'
    if (cache.has(id)) return cache.get(id)
    const formula = parseFormula(raw)
    if (!formula) return
    if (visiting.size > 100 || budget <= 0) return '#超限!'
    visiting.add(id)
    let sum = 0, count = 0, min = Infinity, max = -Infinity
    let error: string | undefined
    ranges: for (const region of formula.regions) {
      if (region.left >= head.length) continue
      for (let r = region.top; r <= Math.min(region.bottom, rows.length); r++) {
        for (let c = region.left; c <= Math.min(region.right, head.length - 1); c++) {
          if (r === row && c === column) continue
          if (--budget < 0) { error = '#超限!'; break ranges }
          const n = resolve(r, c)
          if (n === undefined) continue
          if (typeof n === 'string') { error = n; break ranges }
          sum += n
          count++
          min = Math.min(n, min)
          max = Math.max(n, max)
        }
      }
    }
    visiting.delete(id)
    const n = formula.name === 'COUNT' ? count : formula.name === 'SUM' ? sum :
      !count ? 0 : formula.name === 'MIN' ? min : formula.name === 'MAX' ? max : sum / count
    const result = error ?? (Number.isFinite(n) ? n : '#超限!')
    cache.set(id, result)
    return result
  }
  return rows.map((row, i) => row.map((cell, j) => {
    if (!cell.trimStart().startsWith('=')) return cell
    const n = resolve(i + 1, j)
    return typeof n === 'number' ? String(Number.isInteger(n) ? n : Number(n.toPrecision(15))) : n ?? cell
  }))
}

/** Remap one axis of a rectangle across deletion or drag. A moved row may
 * split a previously continuous range. Retain each piece in the aggregate. */
function shiftInterval(lo: number, hi: number, from: number, to?: number) {
  const pieces: [number, number][] = []
  const add = (a: number, b: number, delta: number) => {
    const low = Math.max(a, lo), high = Math.min(b, hi)
    if (low > high) return
    const last = pieces.at(-1)
    if (last && last[1] + 1 === low + delta) last[1] = high + delta
    else pieces.push([low + delta, high + delta])
  }
  if (to === undefined) {
    add(0, from - 1, 0)
    add(from + 1, hi, -1)
  } else {
    const left = Math.min(from, to), right = Math.max(from, to)
    add(0, left - 1, 0)
    if (to < from) add(from, from, to - from)
    if (to < from) add(to, from - 1, 1)
    else add(from + 1, to, -1)
    if (to >= from) add(from, from, to - from)
    add(right + 1, hi, 0)
  }
  return pieces
}

export function remapFormula(source: string, axis: keyof Cell, from: number, to?: number) {
  const f = parseFormula(source)
  if (!f) return source
  const result = f.regions.flatMap(r => axis === 'row'
    ? shiftInterval(r.top, r.bottom, from, to).map(([top, bottom]) => address({ ...r, top, bottom }))
    : shiftInterval(r.left, r.right, from, to).map(([left, right]) => address({ ...r, left, right })))
  if (result.join(',') === f.regions.map(address).join(',')) return source
  return '=' + f.name + '(' + (result.join(',') || '#REF!') + ')'
}
