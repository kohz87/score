import { useEffect, useState } from 'react'

/** A line that says what is done now changes at most once in so long, so that it can be read. */
export const STEADY_MS = 2_000

/** The words as they were, until the time is up; then the newest ones, whatever came in between. */
export function useSteady(words: string): string {
  const [shown, setShown] = useState(() => ({ words, at: Date.now() }))
  useEffect(() => {
    if (words === shown.words) return
    const change = () => setShown({ words, at: Date.now() })
    const timer = setTimeout(change, Math.max(0, shown.at + STEADY_MS - Date.now()))
    return () => clearTimeout(timer)
  }, [shown, words])
  return shown.words
}
