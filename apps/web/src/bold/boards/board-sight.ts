import type { Box, Point } from './board-geometry.ts'

// From the screen to the board and back: what the canvas shows of it now.

/** Set on the stage by the bar (use-bar-room.ts): how much of the canvas it covers now, in pixels. */
export const COVERED = '--board-covered'
export const STAGE = 'board-stage'

/** What shows of the canvas above the bar, in pixels of the window. */
export function openPart(area: HTMLElement): Box {
  const bar = area.closest<HTMLElement>(`.${STAGE}`)?.style.getPropertyValue(COVERED)
  return {
    ...{ x: area.scrollLeft, y: area.scrollTop, w: area.clientWidth },
    h: Math.max(0, area.clientHeight - (Number.parseFloat(bar ?? '') || 0)),
  }
}
export function sightOf(area: HTMLElement | null, zoom: number): Box {
  const { x, y, w, h } = area ? openPart(area) : { x: 0, y: 0, w: 0, h: 0 }
  return { x: x / zoom, y: y / zoom, w: w / zoom, h: h / zoom }
}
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
