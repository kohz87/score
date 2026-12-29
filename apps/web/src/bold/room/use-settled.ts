import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import { moved, SETTLE_MS } from './approval-queue.ts'

interface Seen {
  drawn: readonly string[] | null
  /** Counts the waits. */
  turn: number
  /** In how many places something stood since the wait began: what comes into one of them waits as well. */
  places: number
}

/**
 * Whether a press may count. Answering one request brings the next into its place, so the second press of a double click
 * would answer one nobody has seen: a press is ignored until what it lands on has stood there for a moment. `drawn`: what
 * can be pressed, in order. The very first card has nothing before it and counts at once.
 * One that only goes starts the wait too: the next may come into its place before the second press does.
 *
 * `settling` is the sign of it: buttons that would ignore a press are drawn as such. The sign goes a little after presses
 * count, by the same clock. An animation has one of its own, which can be ahead when a page is slow to draw: then a button
 * looked ready and a press on it went unheard.
 */
export function useSettled(drawn: readonly string[]): {
  settled: (event?: { detail: number }) => boolean
  settling: boolean
} {
  const [seen, setSeen] = useState<Seen>({ drawn: null, turn: 0, places: 0 })
  const [shown, setShown] = useState(0)
  const before = seen.drawn
  if (before === null) {
    if (drawn.length > 0) setSeen({ ...seen, drawn })
  } else if (before.length !== drawn.length || moved(before, drawn)) {
    const places = Math.max(before.length, shown === seen.turn ? 0 : seen.places)
    const filled = drawn.length > before.length && before.length < places
    const waits = moved(before, drawn) || before.length === 0 || filled
    setSeen({ drawn, turn: waits ? seen.turn + 1 : seen.turn, places })
  }
  const { turn } = seen
  const since = useRef<number | null>(null)
  useLayoutEffect(() => {
    if (turn === 0) return
    since.current = performance.now()
    const timer = setTimeout(() => setShown(turn), SETTLE_MS + 50)
    return () => clearTimeout(timer)
  }, [turn])
  const settled = useCallback((event?: { detail: number }) => {
    if (since.current === null) return true
    const stood = performance.now() - since.current
    // A slow double click (the computer's own setting) is still one: its second press never counts here.
    return stood >= SETTLE_MS && !((event?.detail ?? 0) > 1 && stood < 2 * SETTLE_MS)
  }, [])
  return { settled, settling: shown !== turn }
}
