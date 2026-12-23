import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import { moved, SETTLE_MS } from './approval-queue.ts'

/**
 * Whether a press may count. Answering one request brings the next into its place, so the second press of a double click
 * would answer one nobody has seen: a press is ignored until what it lands on has stood there for a moment. `drawn`: what
 * can be pressed, in order. The very first card has nothing before it and counts at once.
 */
export function useSettled(drawn: readonly string[]): (event?: { detail: number }) => boolean {
  const last = useRef<readonly string[] | null>(null)
  const since = useRef<number | null>(null)
  useLayoutEffect(() => {
    const before = last.current
    if (before === null && drawn.length === 0) return
    last.current = drawn
    if (before === null) return
    if (moved(before, drawn) || (before.length === 0 && drawn.length > 0))
      since.current = performance.now()
  })
  return useCallback((event) => {
    if (since.current === null) return true
    const stood = performance.now() - since.current
    // A slow double click (the computer's own setting) is still one: its second press never counts here.
    return stood >= SETTLE_MS && !((event?.detail ?? 0) > 1 && stood < 2 * SETTLE_MS)
  }, [])
}

/** Whether what is drawn took the place of something else. Only such a card is shown as not yet pressable. */
export function useFollows(id: string | undefined): boolean {
  const [first, setFirst] = useState(id)
  const [follows, setFollows] = useState(false)
  if (first === undefined && id !== undefined) setFirst(id)
  if (!follows && first !== undefined && id !== first) setFollows(true)
  return follows
}
