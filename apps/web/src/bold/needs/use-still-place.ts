import { useEffect, type RefObject } from 'react'

/**
 * RT.U1-30: what the pointer or the focus is on stays where it is when something above it grows (a new ask in an earlier
 * chat). The list scrolls by as much as that thing moved, before the change is painted. Whoever scrolled to something without
 * either of them (a wheel, a finger, a key) is at what stands in the middle of the panel (RT.U4-11).
 */
export function useStillPlace(
  scroller: RefObject<HTMLElement | null>,
  content: RefObject<HTMLElement | null>,
  open: boolean,
): void {
  useEffect(() => {
    const box = scroller.current
    const list = content.current
    if (!open || !box || !list || typeof ResizeObserver === 'undefined') return
    let held: { element: Element; top: number } | null = null
    /** By the pointer or the focus, and not only because it was scrolled to. */
    let chosen = false
    const hold = (target: EventTarget | null, byScroll = false) => {
      chosen = !byScroll
      held =
        target instanceof Element && target !== list && list.contains(target)
          ? { element: target, top: target.getBoundingClientRect().top }
          : null
    }
    const onPointer = (event: PointerEvent) => hold(event.target)
    const onFocus = (event: FocusEvent) => hold(event.target)
    const onLeave = (event: PointerEvent) => {
      // A finger leaves with every touch; what it last touched is still what the person is at.
      if (event.pointerType === 'mouse') hold(document.activeElement)
    }
    const onScroll = () => {
      const { top, bottom, left, width } = box.getBoundingClientRect()
      // At the very top nobody has chosen a place: what is new shows itself there.
      if (!chosen && box.scrollTop <= 0) return void (held = null)
      if (held?.element.isConnected) {
        const now = held.element.getBoundingClientRect()
        held.top = now.top
        if (now.bottom > top && now.top < bottom) return
      }
      hold(document.elementFromPoint(left + width / 2, (top + bottom) / 2), true)
    }
    const observer = new ResizeObserver(() => {
      if (!held?.element.isConnected) return
      const moved = held.element.getBoundingClientRect().top - held.top
      if (Math.abs(moved) < 1) return
      const wanted = box.scrollTop + moved
      // A list shorter than the panel can't scroll that far until it is made long enough.
      if (wanted > box.scrollHeight - box.clientHeight)
        list.style.minHeight = `${wanted + box.clientHeight}px`
      box.scrollTop = wanted
      held.top = held.element.getBoundingClientRect().top
    })
    list.style.removeProperty('min-height')
    observer.observe(list)
    list.addEventListener('pointermove', onPointer)
    list.addEventListener('pointerdown', onPointer)
    list.addEventListener('focusin', onFocus)
    list.addEventListener('pointerleave', onLeave)
    box.addEventListener('scroll', onScroll)
    return () => {
      observer.disconnect()
      list.removeEventListener('pointermove', onPointer)
      list.removeEventListener('pointerdown', onPointer)
      list.removeEventListener('focusin', onFocus)
      list.removeEventListener('pointerleave', onLeave)
      box.removeEventListener('scroll', onScroll)
    }
  }, [scroller, content, open])
}
