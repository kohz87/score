import { readMarkup, type Attributes } from './markup.ts'
import { svgCss, svgNamed, type SvgCss } from './svg-css.ts'

// A browser draws what an SVG names as often as it is named, and a named piece may name others: thirty short lines can ask for
// more shapes than any computer has memory. Since drawings are drawn without a press (decision 284), what it comes to is
// counted first, by the text alone and in time that grows with it. The phone's app counts by the same rule (docs/APP-API.md);
// heavy-svg.json has examples for both. No count foresees everything: what slips through is stopped where it is drawn.

/** More elements than this, with every `<use>` and `url(#…)` followed, isn't drawn. A large chart has some ten thousand. */
export const SVG_MOST = 200_000
/** Elements inside each other, or named by each other. */
const DEEPEST = 500

type Weight = { all: number; elements: number; corners: number }
type Piece = {
  /** Without its prefix. */
  name: string
  inside: Piece[]
  /** What its address names. */
  uses: string[]
  /** What it is painted with. */
  paints: string[]
  /** Where a mark can stand on it. */
  corners: number
  /** Of a style: what stands directly in it. */
  text: string[]
  /** With everything named; elements and corners alone, for what those in it inherit. */
  weight?: Weight
  open?: boolean
}
const CORNER = /[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?|[a-z]/gi
const unprefixed = (name: string) => name.slice(name.indexOf(':') + 1)
const isMoved = (name: string) => name === 'set' || name.startsWith('animate')
/** What a style sheet names for everything isn't painted on these. */
const isGradient = (name: string) => /^(?:linearGradient|radialGradient|stop)$/.test(name)

const cornersOf = (attributes: Attributes) =>
  ['d', 'points'].reduce((sum, key) => sum + (attributes.get(key)?.match(CORNER)?.length ?? 0), 0)

/** What the attributes of an element name, for itself and for all. Null: more than may be. */
function namesOf(name: string, attributes: Attributes) {
  const uses: string[] = []
  const paints: string[] = []
  const laid: string[] = []
  const add = (names: SvgCss, to: string[]) => {
    for (const one of names ?? []) to.push(one)
    return names !== null
  }
  for (const [key, value] of attributes) {
    const isAddress = unprefixed(key) === 'href'
    if (isAddress) {
      if (name !== 'a' && !add(svgNamed(value), uses)) return null
      continue
    }
    const isForAll = isMoved(name) || (key === 'style' && value.includes('--'))
    if (!add(svgCss(value), isForAll ? laid : paints)) return null
    // What an address is changed to.
    if (isMoved(name))
      for (const part of value.split(';'))
        if (/^\s*#/.test(part) && !add(svgNamed(part), laid)) return null
  }
  return { uses, paints, laid }
}

/** Every element of the text; what names it; and what is named for all. Null: more than may be. */
function read(text: string) {
  const piece = (name: string): Piece => ({
    ...{ name, inside: [], uses: [], paints: [], corners: 0, text: [] },
  })
  const root = piece('')
  const ids = new Map<string, Piece>()
  /** Written more than once: browsers don't agree which of them a name means. */
  const twice = new Set<string>()
  const named = new Set<string>()
  /** An id is written in a way that a name could mean it unseen. */
  let isVeiled = false
  let isMoving = false
  const laid = new Set<string>()
  const styles: Piece[] = []
  const open = [root]
  let count = 0
  const isWhole = readMarkup(text, {
    words(from, to) {
      const last = open.at(-1)!
      if (last.name === 'style') last.text.push(text.slice(from, to))
    },
    closes() {
      if (open.length > 1) open.pop()
    },
    opens(fullName, attributes, isEmpty) {
      if (++count > SVG_MOST || open.length > DEEPEST) return false
      const one = piece(unprefixed(fullName))
      const names = namesOf(one.name, attributes)
      if (!names) return false
      one.uses = names.uses
      one.paints = names.paints
      one.corners = cornersOf(attributes)
      names.laid.forEach((name) => laid.add(name))
      for (const list of [names.uses, names.paints]) list.forEach((name) => named.add(name))
      isMoving ||= isMoved(one.name)
      const id = attributes.get('id')
      if (id !== undefined) {
        if (ids.has(id)) twice.add(id)
        else ids.set(id, one)
        isVeiled ||= /[&%\\]/.test(id)
      }
      open.at(-1)!.inside.push(one)
      if (one.name === 'style') styles.push(one)
      if (!isEmpty) open.push(one)
      return true
    },
  })
  if (!isWhole) return null
  for (const style of styles) {
    const names = svgCss(style.text.join(''), true)
    if (!names) return null
    names.forEach((name) => laid.add(name))
  }
  laid.forEach((name) => named.add(name))
  if (isVeiled && (isMoving || named.size > 0)) return null
  if ([...twice].some((id) => named.has(id))) return null
  return { root, ids, laid: [...laid].filter((name) => ids.has(name)), count }
}

/** Whether this drawing would be more than a page can hold. One that can't be counted is. */
export function heavySvg(code: string): boolean {
  // Words that stand for others, attributes that no tag shows, and styles from elsewhere.
  if (/<!ENTITY|<!ATTLIST|<\?xml-stylesheet/i.test(code)) return true
  const found = read(code)
  if (!found) return true
  const { root, ids, laid, count } = found
  if (laid.length * count > SVG_MOST) return true
  const weigh = (piece: Piece | undefined, depth: number): Weight => {
    // One that names itself isn't drawn again.
    if (!piece || piece.open) return { all: 0, elements: 0, corners: 0 }
    if (piece.weight) return piece.weight
    if (depth > 2 * DEEPEST) return { all: Infinity, elements: Infinity, corners: Infinity }
    piece.open = true
    const sum: Weight = { all: 1, elements: 1, corners: piece.corners }
    const add = (one: Piece | undefined) => {
      const { all, elements, corners } = weigh(one, depth + 1)
      sum.all += all
      sum.elements += elements
      sum.corners += corners
    }
    piece.inside.forEach(add)
    for (const name of piece.uses) add(ids.get(name))
    // A paint is inherited by all in it; a mark stands at each corner.
    const paint = (names: readonly string[], elements: number, corners: number) => {
      for (const name of names) {
        const one = ids.get(name)
        const { all } = weigh(one, depth + 1)
        if (all) sum.all += all * (elements + (one!.name === 'marker' ? corners : 0))
      }
    }
    paint(piece.paints, sum.elements, sum.corners)
    if (!isGradient(piece.name)) paint(laid, 1, piece.corners)
    piece.open = false
    piece.weight = sum
    return sum
  }
  return weigh(root, 0).all > SVG_MOST
}
