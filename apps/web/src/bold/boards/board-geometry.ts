import type { BoardColour, BoardItemKind, BoardNewItem } from '@score/contract'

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
const PLACE_MAX = 20_000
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

export const zoomed = (zoom: number, by: number): number =>
  Math.min(ZOOM.max, Math.max(ZOOM.min, Math.round((zoom + by) * 10) / 10))

const NEW: Record<BoardItemKind, Pick<BoardNewItem, 'w' | 'h' | 'text'> & { colour: BoardColour }> =
  {
    sticky: { w: 170, h: 80, colour: '#ffd666', text: 'New card' },
    box: { w: 170, h: 80, colour: '#2f6fe0', text: 'New card' },
    frame: { w: 260, h: 200, colour: '#2a2f39', text: 'Frame' },
  }

/**
 * A new card where the prototype puts it, or in the middle of what is in sight when that place isn't. A little further each
 * time, so that two don't cover each other.
 */
export function newCard(
  kind: BoardItemKind,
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

/** Dark letters on the light colours and white ones on the others, whatever kind of card an agent gives a colour. */
export const isDark = (colour: BoardColour): boolean =>
  colour === '#7c6cf2' || colour === '#2f6fe0' || colour === '#2a2f39'
