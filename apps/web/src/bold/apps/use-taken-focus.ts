import { useEffect, useEffectEvent, useRef, type RefObject } from 'react'

/**
 * Tells when the page in a frame has taken the keyboard, and gives it back to where it was in Score. Only for a frame that nobody
 * can click or reach by key: there it is always the page's doing, also when the frame is `inert` (U3-4b).
 */
export function useTakenFocus(frame: RefObject<HTMLIFrameElement | null>, taken: () => void): void {
  const last = useRef<HTMLElement | null>(null)
  const tell = useEffectEvent(taken)
  useEffect(() => {
    const comes = ({ target }: FocusEvent) => {
      if (target instanceof HTMLElement && target !== frame.current) last.current = target
    }
    const leaves = () => {
      if (!frame.current || document.activeElement !== frame.current) return
      tell()
      window.focus()
      frame.current?.blur()
      if (last.current?.isConnected) last.current.focus()
    }
    document.addEventListener('focusin', comes)
    window.addEventListener('blur', leaves)
    return () => {
      document.removeEventListener('focusin', comes)
      window.removeEventListener('blur', leaves)
    }
  }, [frame])
}
