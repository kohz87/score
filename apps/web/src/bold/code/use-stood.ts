import { useCallback, useLayoutEffect, useRef } from 'react'
import { SETTLE_MS } from '../room/approval-queue.ts'

/** Whether a card has stood on the screen for a moment: until then a press was meant for what was there before. */
export function useStood(): () => boolean {
  const since = useRef(Infinity)
  useLayoutEffect(() => {
    since.current = performance.now()
  }, [])
  return useCallback(() => performance.now() - since.current >= SETTLE_MS, [])
}
