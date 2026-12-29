import type { HomeWork } from '@score/contract'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { homeTotal } from './home-model.ts'
import { onPerson } from './person-here.ts'

/** So long the first answer may take: the server reads at most once a second. */
export const OPENING_MS = 2_000

/**
 * Whether the card stands on Home (NEW LW-u10). That is settled while Home opens, or comes back into sight, and before
 * the person does anything there. After that it neither comes nor goes, so nothing moves under the pointer.
 */
export function useHomeCard(work: (HomeWork & { readAt: number }) | null): boolean {
  const has = work !== null && homeTotal(work) > 0
  const readAt = work?.readAt ?? 0
  // What was read at an earlier visit stands there from the first picture on.
  const [isIn, setIn] = useState(has)
  /** Since when Home is opening; null: it is open. */
  const [opening, setOpening] = useState<number | null>(() => Date.now())
  if (opening !== null && readAt >= opening) {
    setIn(has)
    setOpening(null)
  }
  const newest = useRef(has)
  useLayoutEffect(() => {
    newest.current = has
  }, [has])
  useEffect(() => {
    if (opening === null) return
    const over = () => setOpening(null)
    const timer = setTimeout(over, OPENING_MS)
    const stop = onPerson((isMove) => {
      if (!isMove) over()
    })
    return () => {
      clearTimeout(timer)
      stop()
    }
  }, [opening])
  useEffect(() => {
    const seen = () => {
      if (document.visibilityState !== 'visible') return
      setIn(newest.current)
      setOpening(Date.now())
    }
    document.addEventListener('visibilitychange', seen)
    return () => document.removeEventListener('visibilitychange', seen)
  }, [])
  return isIn
}
