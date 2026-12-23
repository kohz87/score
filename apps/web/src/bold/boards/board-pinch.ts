import { ZOOM, type Point } from './board-geometry.ts'

// Two fingers on a board (RT.U1-30). Pure: places are the window's, `corner` is the canvas' corner there.

export type Fingers = readonly [Point, Point]
export interface Pinch {
  zoom: number
  /** The place of the board between the fingers when they came down. */
  on: Point
  apart: number
}

const middleOf = ([a, b]: Fingers): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })
/** Fingers can't be closer: two that count as one place would zoom without end. */
const apartOf = ([a, b]: Fingers): number => Math.max(10, Math.hypot(a.x - b.x, a.y - b.y))

export function pinchFrom(zoom: number, scroll: Point, corner: Point, fingers: Fingers): Pinch {
  const { x, y } = middleOf(fingers)
  return {
    zoom,
    on: { x: (x - corner.x + scroll.x) / zoom, y: (y - corner.y + scroll.y) / zoom },
    apart: apartOf(fingers),
  }
}

/** The zoom, and where to scroll to, so that the place between the fingers stays between them. */
export function pinched(
  from: Pinch,
  corner: Point,
  fingers: Fingers,
): { zoom: number; scroll: Point } {
  const wanted = (from.zoom * apartOf(fingers)) / from.apart
  const zoom = Math.min(ZOOM.max, Math.max(ZOOM.min, wanted))
  const { x, y } = middleOf(fingers)
  return {
    zoom,
    scroll: { x: from.on.x * zoom - (x - corner.x), y: from.on.y * zoom - (y - corner.y) },
  }
}
