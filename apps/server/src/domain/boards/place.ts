import type { BoardItemKind } from '@score/contract'

// Where a card goes when nobody gave it a place, so that an agent needs no arithmetic. Pure.

export interface Rect {
  x: number
  y: number
  w: number
  h: number
}
export type Size = Pick<Rect, 'w' | 'h'>
type Spot = Pick<Rect, 'x' | 'y'>
interface Taken extends Rect {
  id: string
  kind: BoardItemKind
}

const PLACE_MAX = 20_000
const EDGE = 40
const GAP = 40
/** Wider beside a connected card: the arrow stands in between. */
const ARROW = 60
/** Free space is looked for in this many columns first, so that a board grows down and not away to the right. */
const COLUMNS = 6

export interface Places {
  put(card: Taken): void
  move(id: string, to: Spot): void
  /** Right of that card, or below what is there already; anywhere free when there is no room. */
  beside(id: string, size: Size): Spot | null
  /** Null: the board has no free place. */
  free(size: Size): Spot | null
}

export function createPlaces(cards: Iterable<Taken>): Places {
  /** From top to bottom. */
  const taken = [...cards].sort((a, b) => a.y - b.y)
  const put = (card: Taken) => {
    const below = taken.findIndex(({ y }) => y > card.y)
    taken.splice(below < 0 ? taken.length : below, 0, card)
  }
  /** The first free height in the column at `x`, from `y` down. */
  const down = (x: number, y: number, { w, h }: Size, frames: boolean): number => {
    let top = y
    for (const card of taken) {
      if (card.y >= top + h + GAP) break
      if (!frames && card.kind === 'frame') continue
      if (card.x < x + w + GAP && x < card.x + card.w + GAP)
        top = Math.max(top, card.y + card.h + GAP)
    }
    return top
  }
  const free = (size: Size): Spot | null => {
    let best: Spot | null = null
    for (let column = 0; column < COLUMNS || best === null; column += 1) {
      const x = EDGE + column * (size.w + GAP)
      if (x > PLACE_MAX) break
      const y = down(x, EDGE, size, true)
      if (y <= PLACE_MAX && (best === null || y < best.y)) best = { x, y }
    }
    return best
  }
  return {
    put,
    free,
    move(id, to) {
      const at = taken.findIndex((card) => card.id === id)
      if (at >= 0) put({ ...taken.splice(at, 1)[0]!, ...to })
    },
    beside(id, size) {
      const card = taken.find((one) => one.id === id)
      if (!card) return free(size)
      const x = card.x + card.w + ARROW
      // A frame is no obstacle here: the card beside it may well stand in one.
      const y = down(x, card.y, size, false)
      return x <= PLACE_MAX && y <= PLACE_MAX ? { x, y } : free(size)
    },
  }
}
