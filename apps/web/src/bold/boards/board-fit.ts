import { BOARD_SIDE, type BoardItem } from '@score/contract'
import type { BoardView, SeenItem } from './board-view.ts'

// No card cuts its words (RT.U2-10): one whose text needs more height than was stored is drawn that much higher, for everything on
// the page: arrows, corners and the exported file. What is stored stays, so a shorter text gives the card its own height back.
// Pure; the browser hands in how high and how wide a text is.

/** As board-canvas.css has it: the room inside, and the line of the author. A frame has a border as well. */
const PAD = 10
const FOOT = 16
const BORDER = 2
/** Room for the author and the ⋯. */
const NARROW = 60
/** A longer word is broken, or an address would hold its card wide. */
const WORD = 150

type Written = Pick<BoardItem, 'kind' | 'text'>
export interface Fit {
  /** Measures all of them together, so that `high` knows them. */
  ready(cards: readonly (Written & { w: number })[]): void
  /** How high a card must be at this width; 20 when it is an image. A text that needs more than 4,000 is scrolled in its card. */
  high(card: Written, w: number): number
  /** How narrow it may be pulled. */
  narrow(card: Written): number
}
export interface Lines {
  text: string
  width: number
  bold: boolean
}
/** Asks the browser, in the letters of a card; a frame's are bold. */
export interface TextSize {
  /** Of each text in lines of its width. All at once, for the browser lays the page out anew each time it is asked. */
  high(texts: readonly Lines[]): number[]
  /** Of the widest part that the browser wouldn't break by itself. */
  widest(text: string, bold: boolean): number
}
/** Before a text can be measured, every card has the size it has. */
export const NO_FIT: Fit = { ready() {}, high: () => BOARD_SIDE.min, narrow: () => BOARD_SIDE.min }

const KEPT = 5_000

export function fitOf(size: TextSize): Fit {
  const known = new Map<string, number>()
  const edges = ({ kind }: Written) => 2 * (PAD + (kind === 'frame' ? BORDER : 0))
  const keyOf = ({ kind, text }: Written, w: number | 'word') => `${kind === 'frame'} ${w} ${text}`
  function ready(cards: readonly (Written & { w: number })[]) {
    const fresh = new Map(
      cards.flatMap((card) => {
        const key = keyOf(card, card.w)
        return card.kind === 'image' || known.has(key) ? [] : [[key, card] as const]
      }),
    )
    if (!fresh.size) return
    if (known.size >= KEPT) known.clear()
    const lines = [...fresh.values()].map((card) => ({
      ...{ text: card.text, width: Math.max(0, card.w - edges(card)), bold: card.kind === 'frame' },
    }))
    const highs = size.high(lines)
    ;[...fresh].forEach(([key, card], at) => {
      const needs = edges(card) + FOOT + Math.ceil(highs[at]!)
      known.set(key, Math.min(BOARD_SIDE.max, needs))
    })
  }
  return {
    ready,
    high({ kind, text }, w) {
      if (kind === 'image') return BOARD_SIDE.min
      ready([{ kind, text, w }])
      return known.get(keyOf({ kind, text }, w))!
    },
    narrow(card) {
      const { kind, text } = card
      if (kind === 'image') return BOARD_SIDE.min
      const key = keyOf(card, 'word')
      const widest = known.get(key) ?? size.widest(text, kind === 'frame')
      known.set(key, widest)
      return Math.max(NARROW, Math.min(WORD, Math.ceil(widest)) + edges(card))
    },
  }
}

/** Two of the same card are the same object, so that only what changed is drawn anew. */
export type Fitted = WeakMap<BoardItem, SeenItem['item']>

/** The board with every card as high as its text needs; `typed`: the text in the field of a card, which shows an empty last line too. */
export function fitted(
  view: BoardView,
  fit: Fit,
  typed: { id: string; text: string } | null,
  known: Fitted = new WeakMap(),
): BoardView {
  if (fit === NO_FIT) return view
  // Those of the last picture may be thousands; what is asked again below is known then.
  fit.ready(view.items.flatMap(({ item }) => (known.has(item) ? [] : [item])))
  let changed = false
  const higher = (item: BoardItem): BoardItem => {
    const text = typed?.id === item.id ? typed.text.replace(/\n$/, '\n ') : null
    const same = text === null ? known.get(item) : undefined
    if (same) return same
    const h = Math.max(item.h, fit.high(text === null ? item : { ...item, text }, item.w))
    const next = h === item.h ? item : { ...item, h }
    if (text === null) known.set(item, next)
    return next
  }
  const items = view.items.map((seen) => {
    const item = higher(seen.item)
    if (item === seen.item) return seen
    changed = true
    return { ...seen, item }
  })
  if (!changed) return view
  return { ...view, items, byId: new Map(items.map(({ item }) => [item.id, item])) }
}
