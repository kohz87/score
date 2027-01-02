import { useEffect, useEffectEvent, useRef, type RefObject } from 'react'

/**
 * Tells when the page in a frame has taken the keyboard, and gives it back to where it was in Score. For a frame that nobody can
 * click or reach by key it is always the page's doing, also when the frame is `inert` (U3-4b); for another one `given` says
 * whether the person went there. The answer gives it back at any other time.
 */
export function useTakenFocus(
  frame: RefObject<HTMLIFrameElement | null>,
  taken: () => void,
  given: () => boolean = () => false,
): () => void {
  const last = useRef<HTMLElement | null>(null)
  const tell = useEffectEvent(taken)
  const isGiven = useEffectEvent(given)
  function giveBack() {
    const to = last.current
    window.focus()
    frame.current?.blur()
    if (!to?.isConnected) return
    // A page that went to a place in itself has the keyboard while Score still says that its field has it: then only a new start helps.
    if (document.activeElement === to) to.blur()
    to.focus({ preventScroll: true })
  }
  const back = useEffectEvent(giveBack)
  useEffect(() => {
    // It may have come after the keyboard got where it is.
    const { activeElement: now } = document
    if (now instanceof HTMLElement && now !== frame.current) last.current = now
    const comes = ({ target }: FocusEvent) => {
      if (target instanceof HTMLElement && target !== frame.current) last.current = target
    }
    const leaves = () => {
      if (!frame.current || document.activeElement !== frame.current || isGiven()) return
      back()
      tell()
    }
    document.addEventListener('focusin', comes)
    window.addEventListener('blur', leaves)
    return () => {
      document.removeEventListener('focusin', comes)
      window.removeEventListener('blur', leaves)
    }
  }, [frame])
  return giveBack
}
