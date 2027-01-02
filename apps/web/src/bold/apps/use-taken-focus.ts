import { useEffect, useEffectEvent, useRef, type RefObject } from 'react'

/**
 * Tells when the page in a frame has taken the keyboard, and gives it back to where it was in Score. For a frame that nobody can
 * click or reach by key it is always the page's doing, also when the frame is `inert` (U3-4b); for another one `given` says
 * whether the person went there.
 */
export function useTakenFocus(
  frame: RefObject<HTMLIFrameElement | null>,
  taken: () => void,
  given: () => boolean = () => false,
): void {
  const last = useRef<HTMLElement | null>(null)
  const tell = useEffectEvent(taken)
  const isGiven = useEffectEvent(given)
  useEffect(() => {
    // It may have come after the keyboard got where it is.
    const { activeElement: now } = document
    if (now instanceof HTMLElement && now !== frame.current) last.current = now
    const comes = ({ target }: FocusEvent) => {
      if (target instanceof HTMLElement && target !== frame.current) last.current = target
    }
    const leaves = () => {
      if (!frame.current || document.activeElement !== frame.current || isGiven()) return
      tell()
      window.focus()
      frame.current?.blur()
      if (last.current?.isConnected) last.current.focus({ preventScroll: true })
    }
    document.addEventListener('focusin', comes)
    window.addEventListener('blur', leaves)
    return () => {
      document.removeEventListener('focusin', comes)
      window.removeEventListener('blur', leaves)
    }
  }, [frame])
}
