import { useEffect, useState, type RefObject } from 'react'

/** Whether something is on the screen or close to it. What costs is there only then; its space stays (decision 284). */
export function useNear(box: RefObject<Element | null>, margin = '600px'): boolean {
  const [near, setNear] = useState(() => typeof IntersectionObserver === 'undefined')
  useEffect(() => {
    if (!box.current || typeof IntersectionObserver === 'undefined') return
    const seen = new IntersectionObserver((entries) => setNear(entries.at(-1)!.isIntersecting), {
      rootMargin: margin,
      // The chat scrolls in a box of its own, which the margin around the window says nothing about.
      ...{ scrollMargin: margin },
    })
    seen.observe(box.current)
    return () => seen.disconnect()
  }, [box, margin])
  return near
}
