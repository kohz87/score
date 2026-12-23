import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import type { Point } from './board-geometry.ts'
import { pinchFrom, pinched, type Fingers, type Pinch } from './board-pinch.ts'

const fingersOf = ([a, b]: TouchList): Fingers => [
  { x: a!.clientX, y: a!.clientY },
  { x: b!.clientX, y: b!.clientY },
]

function scrollTo(area: HTMLElement, { x, y }: Point) {
  area.scrollLeft = x
  area.scrollTop = y
}

/**
 * How large the board is drawn, from the tools and from two fingers: they move it and zoom it around their middle at once.
 * Touch events, because a finger on the empty canvas is the browser's own scrolling, which only they can hold back.
 * `ready`: the canvas is on the page.
 */
export function useBoardZoom(scroller: RefObject<HTMLElement | null>, ready: boolean) {
  const [zoom, setZoom] = useState(1)
  const shown = useRef(zoom)
  /** Where the fingers want the canvas once it is drawn at that zoom. */
  const wanted = useRef<{ zoom: number; scroll: Point } | null>(null)

  useLayoutEffect(() => {
    const area = scroller.current
    if (area && shown.current !== zoom) {
      // Else what is at the canvas' corner stays there.
      const kept = {
        x: (area.scrollLeft * zoom) / shown.current,
        y: (area.scrollTop * zoom) / shown.current,
      }
      scrollTo(area, wanted.current?.zoom === zoom ? wanted.current.scroll : kept)
    }
    shown.current = zoom
  }, [scroller, zoom])

  useEffect(() => {
    const area = scroller.current
    if (!area || !ready) return
    let from: Pinch | null = null
    const corner = () => {
      const { left, top } = area.getBoundingClientRect()
      return { x: left, y: top }
    }
    // A finger that comes or goes begins anew from what is drawn now.
    const count = (event: TouchEvent) => {
      wanted.current = null
      from =
        event.touches.length === 2
          ? pinchFrom(
              shown.current,
              { x: area.scrollLeft, y: area.scrollTop },
              corner(),
              fingersOf(event.touches),
            )
          : null
      if (from && event.type === 'touchstart' && event.cancelable) event.preventDefault()
    }
    const move = (event: TouchEvent) => {
      if (!from || event.touches.length !== 2) return
      if (event.cancelable) event.preventDefault()
      const next = pinched(from, corner(), fingersOf(event.touches))
      wanted.current = next
      if (next.zoom !== shown.current) return setZoom(next.zoom)
      scrollTo(area, next.scroll)
    }
    area.addEventListener('touchstart', count, { passive: false })
    area.addEventListener('touchmove', move, { passive: false })
    area.addEventListener('touchend', count)
    area.addEventListener('touchcancel', count)
    return () => {
      area.removeEventListener('touchstart', count)
      area.removeEventListener('touchmove', move)
      area.removeEventListener('touchend', count)
      area.removeEventListener('touchcancel', count)
    }
  }, [scroller, ready])

  return [zoom, setZoom] as const
}
