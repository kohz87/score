import { useCallback, useEffect, useRef, type PointerEvent, type RefObject } from 'react'
import { DRAG_FROM } from './boards/board-geometry.ts'
import { liftedCopy, scrollAtEdge } from './card-lift-dom.ts'

// Picking up a card with mouse, pen and finger (RT.U1-40), as the cards of a board are (boards/use-board-pointer.ts): pointer
// events on the board and the window, never the browser's own drag. That one begins in no browser alike on a button, and the
// title of a card is a button that covers it.

/** A finger that rests this long picks the card up; one that moves before that scrolls the page. */
const HOLD_MS = 300
/** A finger never rests quite still. */
const RESTS_WITHIN = 8

export interface CardLift {
  onLift(id: string): void
  /** The column under the pointer; null: none. Only when it changes. */
  onOver(column: string | null): void
  onDrop(id: string, column: string | null): void
  /** Escape, a second finger, or the browser took the pointer. */
  onCancel(): void
}

/** `boardRef`: holds the columns (`data-column`) and the cards (`data-task-card`). */
export function useCardLift(boardRef: RefObject<HTMLElement | null>, lift: CardLift) {
  const now = useRef(lift)
  useEffect(() => {
    now.current = lift
  })
  const stop = useRef<(() => void) | undefined>(undefined)
  const held = useRef(false)
  /** The press that ends a drag is no click. */
  const swallow = useRef(false)
  useEffect(() => () => stop.current?.(), [])

  /** For the board's element. A page scrolls by touch unless it was listening before the finger came down. */
  const attach = useCallback(
    (element: HTMLElement | null) => {
      boardRef.current = element
      if (!element) return
      // The board still runs from a swipe: the browser keeps this finger for scrolling and would take the card out of it at the
      // first move. It only stops the board; the next one picks up.
      const start = (event: TouchEvent) => {
        if (!event.cancelable) stop.current?.()
      }
      const touch = (event: TouchEvent) => {
        if (held.current && event.cancelable) event.preventDefault()
      }
      const click = (event: MouseEvent) => {
        // A press of a key is a click without a count.
        if (!swallow.current || event.detail === 0) return
        swallow.current = false
        event.preventDefault()
        event.stopPropagation()
      }
      const drag = (event: Event) => event.preventDefault()
      // Not passive: every touch of a passive listener says that it can't be cancelled.
      element.addEventListener('touchstart', start, { passive: false })
      element.addEventListener('touchmove', touch, { passive: false })
      element.addEventListener('click', click, true)
      element.addEventListener('dragstart', drag)
      return () => {
        boardRef.current = null
        element.removeEventListener('touchstart', start)
        element.removeEventListener('touchmove', touch)
        element.removeEventListener('click', click, true)
        element.removeEventListener('dragstart', drag)
      }
    },
    [boardRef],
  )

  const onPointerDown = (event: PointerEvent<HTMLElement>) => {
    if (!event.isPrimary) return
    swallow.current = false
    if (event.button !== 0) return
    const target = event.target as Element
    const card = target.closest<HTMLElement>('[data-task-card]')
    const area = boardRef.current
    // Its own controls stay theirs; the title is the card itself.
    if (!card || !area || target.closest('a, select, input, button:not([data-lifts])')) return
    stop.current?.()

    const id = card.dataset.taskCard!
    const { pointerId } = event
    const mouse = event.pointerType === 'mouse'
    const from = { x: event.clientX, y: event.clientY }
    let at = from
    let copy: ReturnType<typeof liftedCopy> | undefined
    let over: string | null = null
    let frame = 0

    const follow = () => {
      copy?.moveBy(at.x - from.x, at.y - from.y)
      const column = columnAt(area, at)
      if (column === over) return
      over = column
      now.current.onOver(column)
    }
    const tick = () => {
      scrollAtEdge(area, at)
      follow()
      frame = requestAnimationFrame(tick)
    }
    const pickUp = () => {
      window.clearTimeout(timer)
      held.current = swallow.current = true
      copy = liftedCopy(card)
      area.dataset.holding = ''
      now.current.onLift(id)
      tick()
    }
    const timer = mouse ? undefined : window.setTimeout(pickUp, HOLD_MS)

    const move = (next: globalThis.PointerEvent) => {
      if (next.pointerId !== pointerId) return
      // The button went up where no event came from.
      if (mouse && next.buttons === 0) return cancel()
      at = { x: next.clientX, y: next.clientY }
      if (copy) return follow()
      const way = Math.abs(at.x - from.x) + Math.abs(at.y - from.y)
      if (mouse && way > DRAG_FROM) pickUp()
      else if (!mouse && way > RESTS_WITHIN) finish()
    }
    const up = (next: globalThis.PointerEvent) => {
      if (next.pointerId !== pointerId) return
      const lifted = copy !== undefined
      if (lifted) {
        at = { x: next.clientX, y: next.clientY }
        follow()
      }
      finish()
      if (lifted) now.current.onDrop(id, over)
    }
    const cancel = () => {
      const lifted = copy !== undefined
      finish()
      if (lifted) now.current.onCancel()
    }
    const taken = (next: globalThis.PointerEvent) => {
      if (next.pointerId === pointerId) cancel()
    }
    const second = (next: globalThis.PointerEvent) => {
      if (next.pointerId !== pointerId) cancel()
    }
    const key = (next: KeyboardEvent) => {
      if (next.key !== 'Escape' || !copy) return
      next.preventDefault()
      next.stopImmediatePropagation()
      cancel()
    }
    // A finger that rests opens the browser's own menu, which would take the pointer.
    const menu = (next: Event) => {
      if (!mouse || copy) next.preventDefault()
    }
    const finish = () => {
      window.clearTimeout(timer)
      cancelAnimationFrame(frame)
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', taken)
      window.removeEventListener('pointerdown', second, true)
      window.removeEventListener('keydown', key, true)
      window.removeEventListener('contextmenu', menu, true)
      window.removeEventListener('blur', cancel)
      copy?.remove()
      copy = undefined
      held.current = false
      delete area.dataset.holding
      stop.current = undefined
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', taken)
    window.addEventListener('pointerdown', second, true)
    window.addEventListener('keydown', key, true)
    window.addEventListener('contextmenu', menu, true)
    window.addEventListener('blur', cancel)
    stop.current = finish
  }
  return { attach, onPointerDown }
}

/** Only what can be seen of the board counts: a column may reach under the bar beside it. */
function columnAt(area: HTMLElement, at: { x: number; y: number }): string | null {
  const seen = area.getBoundingClientRect()
  if (at.x < seen.left || at.x > seen.right) return null
  for (const column of area.querySelectorAll<HTMLElement>('[data-column]')) {
    const box = column.getBoundingClientRect()
    if (at.x >= box.left && at.x <= box.right && at.y >= box.top && at.y <= box.bottom)
      return column.dataset.column ?? null
  }
  return null
}
