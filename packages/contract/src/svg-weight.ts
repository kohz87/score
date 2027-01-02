// A browser draws what an SVG names as often as it is named, and a named piece may name others: thirty short lines can ask for
// more shapes than any computer has memory. Since drawings are drawn without a press (decision 284), what it comes to is
// counted first, by the text alone and in time that grows with it.

/** More elements than this, with every `<use>` and `url(#…)` followed, isn't drawn. A large chart has some ten thousand. */
export const SVG_MOST = 200_000
/** Elements inside each other, or named by each other. */
const DEEPEST = 500

const ID = /(?:^|\s)(?:xml:)?id\s*=\s*(?:"([^"]*)"|'([^']*)')/i
const NAMED = /(?:href\s*=\s*["']\s*|url\(\s*["']?)#([^"')\s]+)/gi
const namesIn = (text: string) => [...text.matchAll(NAMED)].map(([, name]) => name!)

type Piece = { inside: Piece[]; names: string[]; weight?: number; open?: boolean }

/** Where the tag that begins at `from` ends; a `>` in quotes is a word. -1: nowhere. */
function endOfTag(text: string, from: number): number {
  let quote = ''
  for (let at = from; at < text.length; at++) {
    const sign = text[at]!
    if (quote) {
      if (sign === quote) quote = ''
    } else if (sign === '"' || sign === "'") quote = sign
    else if (sign === '>') return at
  }
  return -1
}

/** Every element of the text; what names it; and what its styles name. Null: more than may be. */
function read(text: string) {
  const root: Piece = { inside: [], names: [] }
  const ids = new Map<string, Piece>()
  const styled: string[] = []
  const open = [root]
  let count = 0
  const lower = text.replace(/[A-Z]/g, (letter) => letter.toLowerCase())
  for (let at = text.indexOf('<'); at >= 0; at = text.indexOf('<', at)) {
    const over = text.startsWith('<!--', at) ? '-->' : text.startsWith('<![CDATA[', at) ? ']]>' : ''
    const end = over ? text.indexOf(over, at) : endOfTag(text, at)
    // Broken from here on: a browser draws nothing of it either.
    if (end < 0) break
    const tag = text.slice(at + 1, end)
    at = end + 1
    if (over || /^[!?]/.test(tag)) continue
    if (tag.startsWith('/')) {
      if (open.length > 1) open.pop()
      continue
    }
    if (++count > SVG_MOST || open.length > DEEPEST) return null
    const piece: Piece = { inside: [], names: namesIn(tag) }
    const id = ID.exec(tag)
    if (id) ids.set((id[1] ?? id[2])!, piece)
    open.at(-1)!.inside.push(piece)
    if (tag.endsWith('/')) continue
    if (/^(?:[^\s:]*:)?style(?:\s|$)/i.test(tag)) {
      const close = lower.indexOf('</', at)
      if (close < 0) break
      styled.push(...namesIn(text.slice(at, close)))
      at = close
    }
    open.push(piece)
  }
  return { root, ids, styled, count }
}

/** Whether this drawing would be more than a page can hold. One that can't be counted is. */
export function heavySvg(code: string): boolean {
  // Words that stand for others, which may stand for others.
  if (/<!ENTITY/i.test(code)) return true
  const found = read(code)
  if (!found) return true
  const { root, ids, styled, count } = found
  const weigh = (piece: Piece | undefined, depth: number): number => {
    // One that names itself isn't drawn again.
    if (!piece || piece.open) return 0
    if (piece.weight !== undefined) return piece.weight
    if (depth > 2 * DEEPEST) return Infinity
    piece.open = true
    let sum = 1
    for (const one of piece.inside) sum += weigh(one, depth + 1)
    for (const name of piece.names) sum += weigh(ids.get(name), depth + 1)
    piece.open = false
    piece.weight = sum
    return sum
  }
  const most = weigh(root, 0)
  // What a style names may be laid on every element.
  const laid = [...new Set(styled)].reduce((sum, name) => sum + weigh(ids.get(name), 0), 0)
  return most + laid * count > SVG_MOST
}
