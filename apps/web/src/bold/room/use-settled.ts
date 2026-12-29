import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import { SETTLE_MS } from './approval-queue.ts'

/** Whether another one now stands where one stood. New ones at the end and ones that only went leave every button alone. */
const replaced = (before: readonly string[], now: readonly string[]) =>
  before.length === 0
    ? now.length > 0
    : before.some((id, index) => now[index] !== undefined && now[index] !== id)

/**
 * Whether a press may count. Answering one request brings the next into its place, so the second press of a double click
 * would answer one nobody has seen: a press is ignored until what it lands on has stood there for a moment. `drawn`: what
 * can be pressed, in order. The very first card has nothing before it and counts at once.
 *
 * `settling` is the sign of it: buttons that would ignore a press are drawn as such. The sign goes a little after presses
 * count, by the same clock. An animation has one of its own, which can be ahead when a page is slow to draw: then a button
 * looked ready and a press on it went unheard.
 */
export function useSettled(drawn: readonly string[]): {
  settled: (event?: { detail: number }) => boolean
  settling: boolean
} {
  const [seen, setSeen] = useState<{ drawn: readonly string[] | null; turn: number }>({
    drawn: null,
    turn: 0,
  })
  const [shown, setShown] = useState(0)
  const before = seen.drawn
  if (before === null ? drawn.length > 0 : before.join('\n') !== drawn.join('\n'))
    setSeen({ drawn, turn: before !== null && replaced(before, drawn) ? seen.turn + 1 : seen.turn })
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
