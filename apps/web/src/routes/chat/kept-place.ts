/** The page's word comes this soon after its scroll; an older scroll was the person's. */
const RECENT_MS = 100

/**
 * Where everything around a frame stands, so that it can be put back after the page in the frame scrolled it. The scroll may be
 * heard of before or after the word of the page.
 */
export function keepPlace(frame: Element): { putBack(): void; stop(): void } {
  const kept = new Map<Element, { now: number; was: number; at: number }>()
  for (let one = frame.parentElement; one; one = one.parentElement)
    kept.set(one, { now: one.scrollTop, was: one.scrollTop, at: -Infinity })
  const scrolled = ({ target }: Event) => {
    const one = target instanceof Document ? target.documentElement : (target as Element)
    const place = kept.get(one)
    if (place && one.scrollTop !== place.now)
      kept.set(one, { now: one.scrollTop, was: place.now, at: performance.now() })
  }
  document.addEventListener('scroll', scrolled, true)
  return {
    putBack() {
      for (const [one, { now, was, at }] of kept) {
        const back =
          one.scrollTop !== now ? now : performance.now() - at < RECENT_MS ? was : one.scrollTop
        if (one.scrollTop !== back) one.scrollTop = back
        kept.set(one, { now: one.scrollTop, was: one.scrollTop, at: -Infinity })
      }
    },
    stop: () => document.removeEventListener('scroll', scrolled, true),
  }
}
