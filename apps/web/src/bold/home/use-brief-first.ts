import { useCallback, useEffect, useRef } from 'react'
import { FOLLOW_SLACK, useFollowEnd } from '../room/follow-end.ts'
import { toTop } from './brief-place.ts'

/**
 * Home follows its end as any chat does. Only a brief that is the last thing there and taller than the view is read from its
 * first line, once. Writing goes on at the end.
 */
export function useBriefFirst(resetKey: string, ready: boolean) {
  const follow = useFollowEnd(resetKey, false)
  const box = useRef<HTMLElement | null>(null)
  const shown = useRef(false)
  const streamRef = useCallback(
    (element: HTMLElement | null) => {
      box.current = element
      follow(element)
    },
    [follow],
  )
  useEffect(() => {
    if (!ready || shown.current) return
    // After the chat has gone to its end, which it does once the messages stand there.
    const frame = requestAnimationFrame(() => {
      const stream = box.current
      const brief = stream?.querySelector('.bold-brief')
      if (!stream || !brief) return
      shown.current = true
      const { bottom, height } = brief.getBoundingClientRect()
      const left = stream.scrollHeight - stream.scrollTop - stream.clientHeight
      const view = stream.getBoundingClientRect()
      // Whoever reads further up stays there, and what was said after the brief comes first.
      const last = left <= FOLLOW_SLACK && bottom + FOLLOW_SLACK >= view.bottom
      if (last && height > stream.clientHeight) toTop(brief)
    })
    return () => cancelAnimationFrame(frame)
  }, [ready])
  const toEnd = useCallback(() => {
    if (box.current) box.current.scrollTop = box.current.scrollHeight
  }, [])
  return { streamRef, toEnd }
}
