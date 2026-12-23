import { BOARD_SIDE, boardImageSize, type BoardImage } from '@score/contract'
import { PLACE_MAX, type Box, type Point } from './board-geometry.ts'

// Making a card larger or smaller by its corners and sides (RT.U2-10), with one arithmetic for every kind. Pure.

export const GRIPS = ['se', 'nw', 'ne', 'sw', 'n', 'e', 's', 'w'] as const
export type Grip = (typeof GRIPS)[number]
export const isGrip = (name: string | undefined): name is Grip =>
  (GRIPS as readonly (string | undefined)[]).includes(name)

/** `h` is missing where the height wasn't pulled: then the card keeps its own, or is as high as its text needs (board-fit.ts). */
export interface Sized {
  x: number
  y: number
  w: number
  h?: number
}
export interface SizeRules {
  image?: BoardImage | undefined
  /** Shift: in proportion, as an image always is. */
  keep?: boolean
  /** The least width of the card, and what its text needs in height at a width. */
  least?: { w: number; h(w: number): number }
}

const FREE = { w: BOARD_SIDE.min, h: () => BOARD_SIDE.min }
const between = (at: number, low: number, high: number) => Math.min(high, Math.max(low, at))
/** What a side can be: the contract's limits, and as far as its moving end may go when that is the left or the upper one. */
const range = (from: number, long: number, back: boolean) => {
  const end = from + long
  return back
    ? { min: Math.max(BOARD_SIDE.min, end - PLACE_MAX), max: Math.min(BOARD_SIDE.max, end) }
    : BOARD_SIDE
}
/** The smallest whole number from `low` on that will do, when `high` does and with it every number above another that does. */
function smallest(low: number, high: number, does: (at: number) => boolean): number {
  while (low < high) {
    const middle = Math.floor((low + high) / 2)
    if (does(middle)) high = middle
    else low = middle + 1
  }
  return low
}

/** The card `from` once this corner or side was pulled so far. The opposite corner or side stays where it is. */
export function resized(
  from: Box,
  grip: Grip,
  by: Point,
  { image, keep = false, least = FREE }: SizeRules = {},
): Sized {
  const [west, north] = [grip.includes('w'), grip.includes('n')]
  const [across, down] = [west || grip.includes('e'), north || grip.includes('s')]
  const wide = range(from.x, from.w, west)
  const high = range(from.y, from.h, north)
  const dx = across ? (west ? -by.x : by.x) : 0
  const dy = down ? (north ? -by.y : by.y) : 0
  const at = (w: number, h: number | undefined): Sized => ({
    x: west ? from.x + from.w - w : from.x,
    y: north && h !== undefined ? from.y + from.h - h : from.y,
    w,
    ...(h !== undefined && { h }),
  })
  // A card that is narrower than that already isn't pushed wider.
  const thin = Math.max(wide.min, image ? 0 : Math.min(least.w, from.w))

  if (!image && !keep) {
    const w = across ? between(Math.round(from.w + dx), thin, wide.max) : from.w
    if (!down) return at(w, undefined)
    // Where the text would need more height than there is up to the board's edge, the width stops.
    const fits = w >= from.w ? w : smallest(w, from.w, (one) => least.h(one) <= high.max)
    const h = Math.round(from.h + dy)
    return at(fits, between(h, Math.min(high.max, Math.max(high.min, least.h(fits))), high.max))
  }

  // A corner goes along the diagonal.
  const long = (across ? from.w * from.w : 0) + (down ? from.h * from.h : 0)
  const pulled = 1 + (dx * from.w + dy * from.h) / long
  const scale = between(
    pulled,
    Math.max(thin / from.w, high.min / from.h),
    Math.min(wide.max / from.w, high.max / from.h),
  )
  let w = between(Math.round(from.w * scale), wide.min, wide.max)
  if (image) {
    let size = boardImageSize(image, w)
    // Rounding may go a pixel over what a side can be.
    while ((size.w > wide.max || size.h > high.max) && w > BOARD_SIDE.min)
      size = boardImageSize(image, --w)
    while ((size.w < wide.min || size.h < high.min) && w < from.w) size = boardImageSize(image, ++w)
    const { x, y } = at(size.w, size.h)
    return { x, y, w: size.w }
  }
  const highAt = (one: number) => between(Math.round((from.h * one) / from.w), high.min, high.max)
  if (w < from.w) w = smallest(w, from.w, (one) => least.h(one) <= highAt(one))
  return at(w, Math.max(highAt(w), Math.min(least.h(w), high.max)))
}

/** The place of a corner or side to press, on the board. */
export interface GripBox extends Box {
  grip: Grip
}
/** On the screen, in pixels: how far a corner reaches into the card, and how large it is. */
const MOUSE = { into: 7, size: 18 }
const FINGER = { into: 10, size: 44 }
/** A side: how thick its strip is, and how much of that lies in the card. */
const STRIP = { into: 4, size: 10 }

/**
 * Where to press, always as large on the screen, whatever the zoom. It lies mostly outside the card, so that the card can still be
 * moved. A finger gets the corners alone: nothing would show it the sides, and beside a card it moves the board.
 */
export function gripBoxes(box: Box, zoom: number, finger: boolean): GripBox[] {
  const { into, size } = finger ? FINGER : MOUSE
  /** From where to where a corner reaches, along one direction. */
  const ends = (from: number, long: number) => {
    // What the card itself needs in its middle; the ⋯ of a card begins 10 from its edges, at any zoom.
    const inside = Math.min(into / zoom, finger ? into : Infinity, long / 3)
    const whole = size / zoom
    // Nothing can be pressed beyond the board's edge.
    const out = Math.min(whole - inside, from)
    return { first: from - out, last: from + long - inside, whole }
  }
  const [across, down] = [ends(box.x, box.w), ends(box.y, box.h)]
  const corners = GRIPS.slice(0, 4).map((grip) => ({
    ...{ grip, w: across.whole, h: down.whole },
    x: grip.includes('w') ? across.first : across.last,
    y: grip.includes('n') ? down.first : down.last,
  }))
  if (finger) return corners
  const thick = STRIP.size / zoom
  const strip = (from: number, long: number) => {
    const inside = Math.min(STRIP.into / zoom, long / 3)
    return { first: from - thick + inside, last: from + long - inside }
  }
  const [beside, above] = [strip(box.x, box.w), strip(box.y, box.h)]
  const width = across.last - across.first - across.whole
  const height = down.last - down.first - down.whole
  const sides: GripBox[] = [
    { grip: 'n', x: across.first + across.whole, y: above.first, w: width, h: thick },
    { grip: 's', x: across.first + across.whole, y: above.last, w: width, h: thick },
    { grip: 'w', x: beside.first, y: down.first + down.whole, w: thick, h: height },
    { grip: 'e', x: beside.last, y: down.first + down.whole, w: thick, h: height },
  ]
  return [...corners, ...sides.filter(({ w, h }) => w > 0 && h > 0)]
}
