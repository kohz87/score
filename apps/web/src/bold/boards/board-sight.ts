import type { Box, Point } from './board-geometry.ts'

// From the screen to the board and back: what the canvas shows of it now.

export const sightOf = (area: HTMLElement | null, zoom: number): Box => ({
  x: (area?.scrollLeft ?? 0) / zoom,
  y: (area?.scrollTop ?? 0) / zoom,
  w: (area?.clientWidth ?? 0) / zoom,
  h: (area?.clientHeight ?? 0) / zoom,
})
export function middleOfSight(area: HTMLElement | null, zoom: number): Point {
  const { x, y, w, h } = sightOf(area, zoom)
  return { x: x + w / 2, y: y + h / 2 }
}
/** The place of the board under this place of the window. */
export function pointOn(area: HTMLElement, zoom: number, { x, y }: Point): Point {
  const corner = area.getBoundingClientRect()
  return {
    x: (x - corner.left + area.scrollLeft) / zoom,
    y: (y - corner.top + area.scrollTop) / zoom,
  }
}
