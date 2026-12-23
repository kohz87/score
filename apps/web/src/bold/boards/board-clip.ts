import {
  BOARD_CHANGES_PER_STEP,
  BOARD_TEXT_MAX,
  BoardNewItemSchema,
  BoardPartIdSchema,
  type BoardLink,
  type BoardNewItem,
} from '@score/contract'
import { newId } from '../../data/ids.ts'
import { readingOrder, type Point } from './board-geometry.ts'
import { placedAround } from './board-group.ts'
import { asNew } from './board-model.ts'
import type { BoardView } from './board-view.ts'

// What Copy puts on the clipboard and what Paste makes of it (RT.U2-8). Pure. Any page and any program can write to the
// clipboard, so what is read there is checked like a request: the contract's cards, strictly, or it isn't ours.

export const CLIP_TYPE = 'application/x-score-board'
/** Room for as many cards as fit, with the longest texts. */
const LONGEST = 40_000_000

export interface Clip {
  /** Each frame after the one it lies in, then the others from back to front: added in this order they lie as they did. */
  cards: BoardNewItem[]
  links: Pick<BoardLink, 'from' | 'to'>[]
}
export const TOO_MANY = `That is too much for one step: ${BOARD_CHANGES_PER_STEP.toLocaleString('en')} cards and connections at most.`
export const fits = ({ cards, links }: Clip): boolean =>
  cards.length + links.length <= BOARD_CHANGES_PER_STEP

/** The cards with the connections between them. */
export function clipOf(view: BoardView, ids: ReadonlySet<string>): Clip {
  const cards = view.items
    .filter(({ item }) => ids.has(item.id))
    .sort((a, b) => a.rank - b.rank)
    .map(({ item }) => asNew(item))
  const links = view.links.filter(({ from, to }) => ids.has(from) && ids.has(to))
  const isFrame = ({ kind }: BoardNewItem) => kind === 'frame'
  return {
    cards: [...cards.filter(isFrame), ...cards.filter((card) => !isFrame(card))],
    links: links.map(({ from, to }) => ({ from, to })),
  }
}

export const writeClip = ({ cards, links }: Clip): string =>
  JSON.stringify({ score: 'board', cards, links })
/** For every other program: the texts, one under the other. */
export const clipText = ({ cards }: Clip): string =>
  readingOrder(cards)
    .map(({ text }) => text)
    .join('\n\n')

/** Null for anything that Copy didn't write. */
export function readClip(raw: string): Clip | null {
  if (!raw || raw.length > LONGEST) return null
  try {
    const { score, cards: listed, links: joined, ...more } = fieldsOf(JSON.parse(raw))
    if (score !== 'board' || Object.keys(more).length) return null
    const cards = listOf(listed).map((card) => BoardNewItemSchema.parse(card))
    const known = new Set(cards.map(({ id }) => id))
    if (!cards.length || known.size !== cards.length) return null
    const links = new Map<string, Clip['links'][number]>()
    for (const link of listOf(joined)) {
      const { from, to } = fieldsOf(link)
      const ends = { from: BoardPartIdSchema.parse(from), to: BoardPartIdSchema.parse(to) }
      if (ends.from !== ends.to && known.has(ends.from) && known.has(ends.to))
        links.set(`${ends.from} ${ends.to}`, ends)
    }
    return { cards, links: [...links.values()] }
  } catch {
    return null
  }
}
const fieldsOf = (value: unknown): Record<string, unknown> => {
  if (typeof value !== 'object' || value === null) throw new Error('Not an object')
  return value as Record<string, unknown>
}
const listOf = (value: unknown): unknown[] => {
  if (!Array.isArray(value) || value.length > BOARD_CHANGES_PER_STEP) throw new Error('Not a list')
  return value
}

/** New cards that look like these, around that point: an id is never used twice. */
export function freshClip({ cards, links }: Clip, at: Point, others: Iterable<Point>): Clip {
  const ids = new Map(cards.map(({ id }) => [id, newId()]))
  return {
    cards: placedAround(cards, at, others).map((card) => ({ ...card, id: ids.get(card.id)! })),
    links: links.map(({ from, to }) => ({ from: ids.get(from)!, to: ids.get(to)! })),
  }
}
export function middleOf({ cards }: Clip): Point {
  const middle = (side: 'x' | 'y', long: 'w' | 'h') =>
    (Math.min(...cards.map((card) => card[side])) +
      Math.max(...cards.map((card) => card[side] + card[long]))) /
    2
  return { x: middle('x', 'w'), y: middle('y', 'h') }
}

export const TEXT_CUT = `The text was longer than ${BOARD_TEXT_MAX.toLocaleString('en')} characters. The rest was left out.`
/** Pasted text as a sticky that shows a good part of it; null for a text without letters. */
export function noteOf(pasted: string): { card: BoardNewItem; cut: boolean } | null {
  // The contract leaves the zero letter out, so it doesn't count.
  const text = pasted.replaceAll('\0', '').replace(/\r\n?/g, '\n').trim()
  if (!text) return null
  // Not between the two halves of an emoji.
  const half = /[\ud800-\udbff]/.test(text.charAt(BOARD_TEXT_MAX - 1)) ? 1 : 0
  const cut = text.length > BOARD_TEXT_MAX
  const kept = cut ? text.slice(0, BOARD_TEXT_MAX - half) : text
  const w = kept.length > 60 ? 280 : 170
  const lines = kept
    .split('\n')
    .reduce((count, line) => count + Math.max(1, Math.ceil((line.length * 8) / (w - 20))), 0)
  const h = Math.min(480, Math.max(80, 36 + lines * 21))
  const card = BoardNewItemSchema.parse({
    ...{ id: newId(), kind: 'sticky', x: 0, y: 0, w, h, colour: '#ffd666', text: kept },
  })
  return { card, cut }
}

/** What a paste brings, the best there is of it. */
export type Pasted =
  { kind: 'cards'; clip: Clip } | { kind: 'files'; files: File[] } | { kind: 'text'; text: string }
export function pastedOf({
  own,
  files,
  text,
  html,
}: {
  own: string
  files: File[]
  text: string
  html: string
}): Pasted | null {
  const clip = readClip(own)
  if (clip) return { kind: 'cards', clip }
  // An office program adds a picture to the text and HTML that were copied. A browser adds only HTML to a picture, and a list of
  // files only their names.
  if (files.length && !(text.trim() && html)) return { kind: 'files', files }
  const plain = text || plainOf(html)
  return plain.trim() ? { kind: 'text', text: plain } : null
}

/** The letters of rich text. The parser runs nothing and loads nothing. */
function plainOf(html: string): string {
  if (!html) return ''
  const { body } = new DOMParser().parseFromString(html, 'text/html')
  for (const one of body.querySelectorAll('script, style, template')) one.remove()
  for (const one of body.querySelectorAll('br, p, div, li, tr, h1, h2, h3, h4')) one.append('\n')
  return (body.textContent ?? '').replace(/\n{3,}/g, '\n\n')
}
