import { useEffect, useRef, type RefObject } from 'react'
import { focusLine, placeOf } from './running-focus.ts'

/**
 * Opens a window over the page, and gives the focus back when it closes: to where it was, or to the line that stands there now. Escape
 * closes it and nothing beneath it. `isBehind`: another window stands in front of it, and has Escape first.
 */
export function useWindow(
  dialog: RefObject<HTMLDialogElement | null>,
  close: () => void,
  isBehind = false,
): void {
  useEffect(() => {
    const element = dialog.current
    const from = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const place = from && placeOf(from)
    if (typeof element?.showModal === 'function' && !element.open) element.showModal()
    element?.querySelector<HTMLElement>('h2[tabindex]')?.focus({ preventScroll: true })
    return () => {
      if (typeof element?.close === 'function' && element.open) element.close()
      if (from?.isConnected) from.focus()
      // Its line went while the window was open, as a failure does that was looked at.
      if (place && document.activeElement !== from) focusLine(place.list, place.at)
    }
  }, [dialog])
  const now = useRef({ close, isBehind })
  useEffect(() => {
    now.current = { close, isBehind }
  })
  useEffect(() => {
    // Before the panel beneath it, and also when the focus was on a button that can't be pressed any more.
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || now.current.isBehind) return
      event.preventDefault()
      event.stopPropagation()
      now.current.close()
    }
    window.addEventListener('keydown', escape, true)
    return () => window.removeEventListener('keydown', escape, true)
  }, [])
}
