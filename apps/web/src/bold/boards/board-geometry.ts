import {
  boardImageSize,
  type BoardColour,
  type BoardImage,
  type BoardItemKind,
  type BoardLink,
  type BoardNewItem,
} from '@score/contract'

// Places and sizes on a board, from the prototype (make.js, "Boards"). Pure.

export interface Box {
  x: number
  y: number
  w: number
  h: number
}
export interface Point {
  x: number
  y: number
}

export const BOARD_SIZE = { w: 1400, h: 900 }
/** The contract's furthest place. */
export const PLACE_MAX = 20_000
/** Room beyond the outermost card, for its own menu and for a card to be dragged further. */
const MARGIN = 200
export const DRAG_FROM = 3
export const ZOOM = { min: 0.5, max: 1.6, step: 0.1 }

/** Where the line from the middle of `a` to the middle of `b` leaves `a`. */
export function edgePoint(a: Box, b: Box): Point {
  const cx = a.x + a.w / 2
  const cy = a.y + a.h / 2
  const dx = b.x + b.w / 2 - cx
  const dy = b.y + b.h / 2 - cy
  if (dx === 0 && dy === 0) return { x: cx, y: cy }
  const s = Math.min(Math.abs(a.w / 2 / (dx || 1e-9)), Math.abs(a.h / 2 / (dy || 1e-9)))
  return { x: cx + dx * s, y: cy + dy * s }
}

/** The canvas grows with what lies on it. */
export function canvasSize(boxes: Iterable<Box>): { w: number; h: number } {
  let { w, h } = BOARD_SIZE
  for (const box of boxes) {
    w = Math.max(w, box.x + box.w + MARGIN)
    h = Math.max(h, box.y + box.h + MARGIN)
  }
  return { w, h }
}

const place = (at: number) => Math.min(PLACE_MAX, Math.max(0, Math.round(at)))
/** Whole numbers, never under 0. */
export const placed = ({ x, y }: Point): Point => ({ x: place(x), y: place(y) })

/** These cards moved together: as far as the board's edges let all of them go, so that they lie to each other as before. */
export function shifted(from: ReadonlyMap<string, Point>, by: Point): Map<string, Point> {
  const along = (side: 'x' | 'y') => {
    let [first, last] = [PLACE_MAX, 0]
    for (const at of from.values()) {
      first = Math.min(first, at[side])
      last = Math.max(last, at[side])
    }
    return Math.min(PLACE_MAX - last, Math.max(-first, Math.round(by[side])))
  }
  const [x, y] = [along('x'), along('y')]
  return new Map([...from].map(([id, at]) => [id, { x: at.x + x, y: at.y + y }]))
}

/** The box between two corners, whichever they are. */
export const between = (a: Point, b: Point): Box => ({
  ...{ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y) },
  ...{ w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) },
})
export const covers = (outer: Box, { x, y, w, h }: Box): boolean =>
  x >= outer.x && y >= outer.y && x + w <= outer.x + outer.w && y + h <= outer.y + outer.h

export const zoomed = (zoom: number, by: number): number =>
  Math.min(ZOOM.max, Math.max(ZOOM.min, Math.round((zoom + by) * 10) / 10))

/** An image needs its picture first (board-uploads.ts). */
export type DrawnKind = Exclude<BoardItemKind, 'image'>
const NEW: Record<DrawnKind, Pick<BoardNewItem, 'w' | 'h' | 'text'> & { colour: BoardColour }> = {
  sticky: { w: 170, h: 80, colour: '#ffd666', text: 'New card' },
  box: { w: 170, h: 80, colour: '#2f6fe0', text: 'New card' },
  frame: { w: 260, h: 200, colour: '#2a2f39', text: 'Frame' },
}

/**
 * A new card where the prototype puts it, or in the middle of what is in sight when that place isn't. A little further each
 * time, so that two don't cover each other.
 */
export function newCard(
  kind: DrawnKind,
  id: string,
  sight: Box,
  random: () => number = Math.random,
): BoardNewItem {
  const { w, h, colour, text } = NEW[kind]
  const by = { x: Math.round(random() * 60), y: Math.round(random() * 60) }
  let at = { x: 600 + by.x, y: 80 + by.y }
  const inSight =
    at.x >= sight.x &&
    at.y >= sight.y &&
    at.x + w <= sight.x + sight.w &&
    at.y + h <= sight.y + sight.h
  if (!inSight)
    at = {
      x: sight.x + (sight.w - w) / 2 + by.x - 30,
      y: sight.y + (sight.h - h) / 2 + by.y - 30,
    }
  return { id, kind, ...placed(at), w, h, colour, text }
}

/** How wide an image is when its lower right corner was pulled this far: along its diagonal, so always in proportion. */
export function pulled(image: BoardImage, { w, h }: Pick<Box, 'w' | 'h'>, by: Point): number {
  const along = (by.x * w + by.y * h) / (w * w + h * h)
  return boardImageSize(image, w + along * w).w
}

/** Dark letters on the light colours and white ones on the others, whatever kind of card an agent gives a colour. */
export const isDark = (colour: BoardColour): boolean =>
  colour === '#7c6cf2' || colour === '#2f6fe0' || colour === '#2a2f39'

/** From top to bottom, then from left to right. */
export const readingOrder = <T extends Point & { id: string }>(items: readonly T[]): T[] =>
  [...items].sort((a, b) => a.y - b.y || a.x - b.x || (a.id < b.id ? -1 : 1))

/** What Tab goes through: the cards in reading order, then the connections in the order of their cards. */
export function tabOrder(
  items: readonly (Point & { id: string })[],
  links: readonly BoardLink[],
): string[] {
  const cards = readingOrder(items).map(({ id }) => id)
  const nth = new Map(cards.map((id, at) => [id, at]))
  const place = ({ from, to }: BoardLink) => nth.get(from)! * cards.length + nth.get(to)!
  return [...cards, ...[...links].sort((a, b) => place(a) - place(b)).map(({ id }) => id)]
}

/** The next one, around the end; the first or the last when none is chosen. */
export function reached(order: readonly string[], now: string | null, by: 1 | -1): string | null {
  const at = now === null ? -1 : order.indexOf(now)
  const next = at < 0 ? (by === 1 ? 0 : order.length - 1) : at + by + order.length
  return order[next % (order.length || 1)] ?? null
}

/** A click this far from a connection still means it. */
export const LINK_NEAR = 8
/** The connection nearest to that point; null when none is near enough. */
export function linkNear(
  links: readonly BoardLink[],
  byId: ReadonlyMap<string, Box>,
  { x, y }: Point,
  near = LINK_NEAR,
): string | null {
  let best: { id: string; far: number } | null = null
  for (const { id, from, to } of links) {
    const [a, b] = [byId.get(from), byId.get(to)]
    if (!a || !b) continue
    const [start, end] = [edgePoint(a, b), edgePoint(b, a)]
    const [dx, dy] = [end.x - start.x, end.y - start.y]
    const long = dx * dx + dy * dy
    const along = long ? ((x - start.x) * dx + (y - start.y) * dy) / long : 0
    const on = Math.min(1, Math.max(0, along))
    const far = Math.hypot(x - start.x - on * dx, y - start.y - on * dy)
    if (far <= near && (!best || far < best.far)) best = { id, far }
  }
  return best?.id ?? null
}

/** Where to scroll to, so that the box is in sight with some room around it. */
export function scrolledTo(sight: Box, box: Box, room = 24): Point {
  const along = (at: number, size: number, from: number, long: number) => {
    const [first, last] = [from - room, from + long + room]
    if (first < at || last - first > size) return Math.max(0, first)
    return last > at + size ? last - size : at
  }
  return {
    x: along(sight.x, sight.w, box.x, box.w),
    y: along(sight.y, sight.h, box.y, box.h),
  }
}
