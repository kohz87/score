import { BOARD_SIDE, compareBoardLayers, type BoardItem, type BoardLink } from '@score/contract'
import { edgePoint, isDark } from './board-geometry.ts'

// A board as an SVG file (RT.U2-5), drawn from its data and not copied from the page. It holds `rect`, `line`, `text`, `tspan` and
// `marker`, and `image` for a picture whose bytes are in the file itself (`isPictureData`), and nothing else: no address, style or
// script. The texts are escaped; everything else is a number or written here.

/** How wide a line is in the letters of a card. */
export type Measure = (text: string, bold: boolean) => number

export const EXPORT_FONT = 'Hanken Grotesk, Arial, sans-serif'
export const LETTER = 14
const LINE = 20
const PAD = 10
const EDGE = 40
const INK = {
  arrow: '#9aa1ad',
  frame: '#5f6673',
  dark: '#2a2112',
  light: '#ffffff',
  missing: '#e4e6eb',
}

/** Without a browser: a little too wide rather than too narrow. */
const guess: Measure = (text) => {
  let width = 0
  for (const letter of text) width += letter.codePointAt(0)! < 0x1100 ? 0.6 * LETTER : LETTER
  return width
}

/** What XML can't hold goes, and a carriage return, which a reader would change, is written as a code. */
export const xmlText = (text: string): string =>
  text
    .toWellFormed()
    // eslint-disable-next-line no-control-regex -- these are the ones XML 1.0 forbids
    .replace(/[\0-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/g, '')
    .replace(/[&<>"'\r]/g, (sign) => `&#${sign.charCodeAt(0)};`)

/** The lines that fit in, and the rest, which is only there beyond the largest card. Together they are the text, letter for letter. */
export function linesOf(
  text: string,
  { width, most, bold }: { width: number; most: number; bold: boolean },
  measure: Measure,
): { seen: string[]; rest: string } {
  const seen: string[] = []
  let at = 0
  while (at < text.length && seen.length < most) {
    let end = at
    /** After the last space: the line may end here. */
    let gap = at
    while (end < text.length) {
      const letter = String.fromCodePoint(text.codePointAt(end)!)
      const next = end + letter.length
      if (letter === '\n') {
        gap = next
        break
      }
      const blank = /\s/u.test(letter)
      if (!blank && end > at && measure(text.slice(at, next), bold) > width) {
        if (gap === at) gap = end
        break
      }
      end = next
      if (blank) gap = next
      if (next === text.length) gap = next
    }
    seen.push(text.slice(at, gap))
    at = gap
  }
  return { seen, rest: text.slice(at) }
}

/** As `dir="auto"` does it: the first letter with a direction decides. */
const isRightToLeft = (text: string) =>
  /^[^\p{L}]*[\p{Script=Hebrew}\p{Script=Arabic}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}]/u.test(
    text,
  )

/** By the id of the file: its bytes, written out. */
export type Pictures = ReadonlyMap<string, string>
/** The four kinds that a browser only paints. An SVG could hold more than a picture, and an address would be asked for. */
export const isPictureData = (data: string): boolean =>
  /^data:image\/(?:png|jpeg|gif|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(data)

/** The picture and its name below it; a quiet field where the picture is missing. */
function imageOf({ x, y, w, h, text, image }: BoardItem, pictures: Pictures, measure: Measure) {
  const data = image && pictures.get(image.mediaId)
  const box = `x="${x}" y="${y}" width="${w}" height="${h}"`
  const picture =
    data !== undefined && isPictureData(data)
      ? `<image ${box} href="${data}"/>`
      : `<rect ${box} rx="8" fill="${INK.missing}"/>`
  const { seen, rest } = linesOf(text, { width: Math.max(w, 120), most: 1, bold: false }, measure)
  const hidden = rest && `<tspan display="none">${xmlText(rest)}</tspan>`
  return `${picture}\n<text xml:space="preserve" font-family="${EXPORT_FONT}" font-size="${LETTER}" fill="${INK.frame}"><tspan x="${x}" y="${y + h + LINE}">${xmlText(seen[0] ?? '')}</tspan>${hidden}</text>`
}

/** What a card is higher than its text: the page gives the last 16px to the author. */
const BESIDE = 2 * PAD + 16
/** As high as its text needs: the letters of a file are often wider than the page's. */
function whole(item: BoardItem, measure: Measure): BoardItem {
  const { kind, w, h, text } = item
  if (kind === 'image') return item
  const lines = { width: w - 2 * PAD, most: Infinity, bold: kind === 'frame' }
  const needs = BESIDE + linesOf(text, lines, measure).seen.length * LINE
  return needs > h ? { ...item, h: Math.max(h, Math.min(BOARD_SIDE.max, needs)) } : item
}

function cardOf(item: BoardItem, pictures: Pictures, measure: Measure): string {
  const { kind, x, y, w, h, colour, text } = item
  if (kind === 'image') return imageOf(item, pictures, measure)
  const frame = kind === 'frame'
  const rect = frame
    ? `<rect x="${x + 1}" y="${y + 1}" width="${w - 2}" height="${h - 2}" rx="8" fill="none" stroke="${INK.arrow}" stroke-width="2" stroke-dasharray="6 4"/>`
    : `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${kind === 'box' ? 12 : 8}" fill="${colour}"/>`
  const back = isRightToLeft(text)
  const left = back ? x + w - PAD : x + PAD
  const most = Math.max(1, Math.floor((h - BESIDE) / LINE))
  const { seen, rest } = linesOf(text, { width: w - 2 * PAD, most, bold: frame }, measure)
  const lines = seen.map(
    (line, at) => `<tspan x="${left}" y="${y + PAD + LETTER + at * LINE}">${xmlText(line)}</tspan>`,
  )
  const hidden = rest && `<tspan display="none">${xmlText(rest)}</tspan>`
  const ink = frame ? INK.frame : isDark(colour) ? INK.light : INK.dark
  return `${rect}\n<text xml:space="preserve" font-family="${EXPORT_FONT}" font-size="${LETTER}"${frame ? ' font-weight="600"' : ''}${back ? ' direction="rtl"' : ''} fill="${ink}">${lines.join('')}${hidden}</text>`
}

export function svgOf(
  {
    items: shown,
    links,
  }: {
    items: readonly BoardItem[]
    links: readonly BoardLink[]
  },
  measure: Measure = guess,
  pictures: Pictures = new Map(),
): { svg: string; w: number; h: number } {
  const items = shown.map((item) => whole(item, measure))
  const byId = new Map(items.map((item) => [item.id, item]))
  let [left, top, right, bottom] = items.length ? [Infinity, Infinity, 0, 0] : [0, 0, 320, 200]
  for (const { x, y, w, h } of items) {
    left = Math.min(left, x)
    top = Math.min(top, y)
    right = Math.max(right, x + w)
    bottom = Math.max(bottom, y + h)
  }
  const [w, h] = [right - left + 2 * EDGE, bottom - top + 2 * EDGE]
  const round = (at: number) => Math.round(at * 100) / 100
  const arrows = links.flatMap((link) => {
    const [from, to] = [byId.get(link.from), byId.get(link.to)]
    if (!from || !to) return []
    const [a, b] = [edgePoint(from, to), edgePoint(to, from)]
    return [
      `<line x1="${round(a.x)}" y1="${round(a.y)}" x2="${round(b.x)}" y2="${round(b.y)}" stroke="${INK.arrow}" stroke-width="2" marker-end="url(#arrow)"/>`,
    ]
  })
  const head = (y: number) =>
    `<line x1="1" y1="${y}" x2="9" y2="5" stroke="${INK.arrow}" stroke-width="2"/>`
  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="${left - EDGE} ${top - EDGE} ${w} ${h}">`,
    `<marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto">${head(0)}${head(10)}</marker>`,
    `<rect x="${left - EDGE}" y="${top - EDGE}" width="${w}" height="${h}" fill="#ffffff"/>`,
    ...arrows,
    ...[...items].sort(compareBoardLayers).map((item) => cardOf(item, pictures, measure)),
    '</svg>',
  ].join('\n')
  return { svg, w, h }
}
