import { useEffect, useRef, type PointerEvent, type RefObject } from 'react'
import { DRAG_FROM, placed, type Point } from './board-geometry.ts'

export interface BoardPointer {
  zoom: number
  /** The board's scroller: two fingers move it. */
  scroller: RefObject<HTMLElement | null>
  /** Where the card is drawn now; undefined when it isn't there. */
  placeOf(id: string): Point | undefined
  /** The button went down at this place of the board, on a card or on none. True: that was all, no drag begins. */
  onDown(id: string | null, at: Point): boolean
  onDrag(id: string, to: Point): void
  onDrop(id: string, from: Point): void
  /** The drag ends and nothing moved: a second finger came, or the browser took the pointer. */
  onCancel(): void
}

/**
 * Dragging with mouse, pen and finger. One listener on the canvas instead of one on each card, so that a card that is drawn
 * anew between down and up loses nothing. Give the answer to the canvas as `onPointerDown`.
 */
export function useBoardPointer(board: BoardPointer) {
  const end = useRef<(() => void) | undefined>(undefined)
  useEffect(() => () => end.current?.(), [])

  return (event: PointerEvent<HTMLElement>) => {
    // Further fingers belong to the gesture that the first one began.
    if (!event.isPrimary || event.button !== 0) return
    const target = event.target as Element
    if (target.closest('textarea, button, .board-question')) return
    const id = target.closest<HTMLElement>('[data-board-item]')?.dataset.boardItem ?? null
    const area = board.scroller.current
    if (!area) return
    const corner = area.getBoundingClientRect()
    const at = {
      x: (event.clientX - corner.left + area.scrollLeft) / board.zoom,
      y: (event.clientY - corner.top + area.scrollTop) / board.zoom,
    }
    if (board.onDown(id, at) || id === null) return
    const start = board.placeOf(id)
    if (!start) return
    end.current?.()

    const { pointerId: first, clientX, clientY } = event
    const seen = { x: area.scrollLeft, y: area.scrollTop }
    let moved = false
    /** The fingers, once there are two. */
    let fingers: Map<number, Point> | undefined

    const move = (now: globalThis.PointerEvent) => {
      if (fingers) {
        const before = fingers.get(now.pointerId)
        if (!before) return
        fingers.set(now.pointerId, { x: now.clientX, y: now.clientY })
        area.scrollLeft -= (now.clientX - before.x) / fingers.size
        area.scrollTop -= (now.clientY - before.y) / fingers.size
        return
      }
      if (now.pointerId !== first) return
      const dx = now.clientX - clientX + area.scrollLeft - seen.x
      const dy = now.clientY - clientY + area.scrollTop - seen.y
      if (!moved && Math.abs(dx) + Math.abs(dy) <= DRAG_FROM) return
      moved = true
      board.onDrag(id, placed({ x: start.x + dx / board.zoom, y: start.y + dy / board.zoom }))
    }
    const down = (now: globalThis.PointerEvent) => {
      if (now.pointerType !== 'touch' || now.pointerId === first || fingers) return
      if (moved) board.onCancel()
      moved = false
      fingers = new Map([
        [first, { x: last.x, y: last.y }],
        [now.pointerId, { x: now.clientX, y: now.clientY }],
      ])
    }
    const last = { x: clientX, y: clientY }
    const follow = (now: globalThis.PointerEvent) => {
      if (now.pointerId === first) Object.assign(last, { x: now.clientX, y: now.clientY })
    }
    const up = (now: globalThis.PointerEvent) => {
      if (fingers) {
        fingers.delete(now.pointerId)
        if (fingers.size === 0) finish()
        return
      }
      if (now.pointerId !== first) return
      if (moved && now.type === 'pointerup') board.onDrop(id, start)
      else if (moved) board.onCancel()
      moved = false
      finish()
    }
    const finish = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointermove', follow)
      window.removeEventListener('pointerdown', down, true)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', up)
      end.current = undefined
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointermove', follow)
    window.addEventListener('pointerdown', down, true)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', up)
    end.current = finish
  }
}
