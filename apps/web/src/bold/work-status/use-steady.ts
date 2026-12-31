import { useEffect, useState } from 'react'

/** A line that says what is done now changes at most once in so long, so that it can be read. */
export const STEADY_MS = 2_000

// Not by this device's clock: set back, it would hold a line for as long.
/** The words as they were, until the time is up; then the newest ones, whatever came in between. `since` goes with its words. */
export function useSteady(words: string, since: string | null = null) {
  const [shown, setShown] = useState(() => ({ words, since, at: performance.now() }))
  useEffect(() => {
    if (words === shown.words && since === shown.since) return
    const change = () => setShown({ words, since, at: performance.now() })
    const timer = setTimeout(change, Math.max(0, shown.at + STEADY_MS - performance.now()))
    return () => clearTimeout(timer)
  }, [shown, since, words])
  return shown
}
