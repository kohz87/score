import { useEffect, useRef, type PointerEvent, type RefObject } from 'react'
import { between, DRAG_FROM, shifted, type Box, type Point } from './board-geometry.ts'
import { pointOn } from './board-sight.ts'
import { isGrip, type Grip } from './board-size.ts'

export interface BoardPointer {
  zoom: number
  /** The board's scroller: two fingers move it. */
  scroller: RefObject<HTMLElement | null>
  /** The cards that a drag from this one moves, where they are drawn now and how large. */
  placesOf(id: string): ReadonlyMap<string, Box>
  /** The button went down at this place of the board, on a card or on none. Null: that was all. */
  onDown(id: string | null, at: Point, shift: boolean): 'drag' | 'mark' | null
  /** It went up on the card where it had gone down, after a `drag` or a `mark` that never began. */
  onTap(id: string, shift: boolean): void
  onDrag(to: ReadonlyMap<string, Point>): void
  /** A corner or side of the card is pulled this far; `keep`: Shift is held. */
  onPull(id: string, grip: Grip, from: Box, by: Point, keep: boolean): void
  onDrop(from: ReadonlyMap<string, Box>): void
  /** A frame is being drawn; `onMarked`: it is done. */
  onMark(box: Box): void
  onMarked(box: Box): void
  /** The drag ends and nothing moved: a second finger came, or the browser took the pointer. */
  onCancel(): void
}

/** How far a finger goes before it is a drag. */
const TOUCH_FROM = 8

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
    if (target.closest('textarea, button, .board-question, .board-upload')) return
    const held = target.closest<HTMLElement>('[data-board-grip]')?.dataset
    const grip = isGrip(held?.boardGrip) ? held.boardGrip : null
    const id =
      held?.gripOf ?? target.closest<HTMLElement>('[data-board-item]')?.dataset.boardItem ?? null
    const area = board.scroller.current
    if (!area) return
    const at = pointOn(area, board.zoom, { x: event.clientX, y: event.clientY })
    // Its card is chosen already.
    const does = grip ? 'drag' : board.onDown(id, at, event.shiftKey)
    if (does === null) return
    const start = does === 'drag' ? board.placesOf(id!) : new Map<string, Box>()
    end.current?.()

    const { pointerId: first, clientX, clientY, shiftKey: shift } = event
    // A finger never rests: a tap would push the card a little.
    const from = event.pointerType === 'touch' ? TOUCH_FROM : DRAG_FROM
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
      if (!moved && Math.abs(dx) + Math.abs(dy) <= from) return
      moved = true
      const by = { x: dx / board.zoom, y: dy / board.zoom }
      if (does === 'mark') board.onMark(marked())
      else if (grip) {
        const box = start.get(id!)
        if (box) board.onPull(id!, grip, box, by, now.shiftKey)
      } else board.onDrag(shifted(start, by))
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
    /** From where the button went down to where the pointer is. */
    const marked = () => between(at, pointOn(area, board.zoom, last))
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
      const up = now.type === 'pointerup'
      if (moved && !up) board.onCancel()
      else if (moved && does === 'mark') board.onMarked(marked())
      else if (moved) board.onDrop(start)
      else if (up && id !== null && !grip) board.onTap(id, shift)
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
    window.addEventListener('pointermove', follow)
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerdown', down, true)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', up)
    end.current = finish
  }
}
