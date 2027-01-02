import { useEffect, useRef, useState, useSyncExternalStore, type RefObject } from 'react'
import { watchPage } from './page-pulse.ts'
import { pages } from './page-runs.ts'
import { useNear } from './use-near.ts'

/** What hasn't loaded by then hangs. */
const PATIENCE_MS = 10_000

/** Whether what has this key may run, or was stopped because it hung. */
export const useMayRun = (key: string): boolean =>
  !useSyncExternalStore(pages.subscribe, pages.get).still.has(key)

/**
 * A closed frame of the chat that nobody pressed for: it is there only while it is near the screen, starts when the one before it has
 * answered, and is gone when it stops answering.
 */
export function useRun(key: string, box: RefObject<Element | null>) {
  const giveBack = useRef<() => void>(() => {})
  const unwatch = useRef<(() => void) | null>(null)
  const near = useNear(box)
  const { round, still } = useSyncExternalStore(pages.subscribe, pages.get)
  const start = `${round} ${key}`
  /** The start whose turn it is: after a hang no frame of the next round is there before it. */
  const [turn, setTurn] = useState<string | null>(null)
  const wanted = near && !still.has(key)
  const loads = wanted && turn === start
  useEffect(() => {
    if (!wanted) return
    const back = pages.queue.ask(() => {
      pages.starts(key)
      setTurn(start)
    })
    giveBack.current = () => {
      pages.started(key)
      back()
    }
    return () => {
      unwatch.current?.()
      unwatch.current = null
      pages.gone(key)
      back()
      setTurn(null)
    }
  }, [wanted, key, start])
  useEffect(() => {
    if (!loads) return
    const timer = setTimeout(() => {
      if (!unwatch.current) pages.hangs(round)
    }, PATIENCE_MS)
    return () => clearTimeout(timer)
  }, [loads, round])
  /** The frame has loaded: `inside` is the window that is asked from now on, and `hello` its first word. */
  function watch(
    inside: Window | null | undefined,
    hello: string | null,
    says: (what: unknown) => void,
  ) {
    unwatch.current?.()
    unwatch.current = watchPage(inside, hello, {
      answers: () => giveBack.current(),
      silent: () => pages.hangs(round),
      says,
    })
    // The server's words in place of a page: nothing to wait for.
    if (!unwatch.current) giveBack.current()
  }
  return { loads, isStill: still.has(key), watch }
}
