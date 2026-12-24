import { useLayoutEffect, type RefObject } from 'react'

/** The field grows with what wraps, not only with newlines; CSS caps it at some lines, and then it scrolls. */
export function useGrowingText(
  fieldRef: RefObject<HTMLTextAreaElement | null>,
  text: string,
  on = true,
) {
  useLayoutEffect(() => {
    const box = fieldRef.current
    if (!on || !box) return
    box.style.height = 'auto'
    // Text that fits needs no height of its own: one measured before the look was there would stay too low or too high.
    if (box.scrollHeight > box.clientHeight) box.style.height = `${box.scrollHeight}px`
  }, [fieldRef, on, text])
}
