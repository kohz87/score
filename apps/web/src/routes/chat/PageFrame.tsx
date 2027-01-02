import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { useTakenFocus } from '../../bold/apps/use-taken-focus.ts'
import { keepPlace } from './kept-place.ts'
import { watchPage } from './page-pulse.ts'
import { pages } from './page-runs.ts'
import { useNear } from './use-near.ts'

/** A page that hasn't loaded by then hangs. */
const PATIENCE_MS = 10_000
/** A page may put its cursor in a field when it starts; one that goes on taking the keyboard or scrolling the chat is stopped. */
const TAKES_MOST = 3
/** After a Tab the keyboard may go into a page. */
const TAB_MS = 1_000

/** A press in a page comes this long after the last one in Score, or it wasn't one. */
const PRESS_MS = 700

let tabbed = -Infinity
let pressed = -Infinity
if (typeof window !== 'undefined')
  for (const kind of ['keydown', 'pointerdown'] as const)
    window.addEventListener(
      kind,
      (event) => {
        pressed = performance.now()
        if ('key' in event && event.key === 'Tab') tabbed = pressed
      },
      true,
    )
/** Whether the person went into this frame: with Tab, or by a press that Score itself didn't see. */
function wentInto(frame: HTMLIFrameElement | null): boolean {
  if (performance.now() - tabbed < TAB_MS) return true
  return (
    (frame?.matches(':hover') ?? false) &&
    navigator.userActivation.isActive &&
    performance.now() - pressed > PRESS_MS
  )
}

/** Whether the page with this address may run, or was stopped because it hung. */
export const usePageMay = (src: string): boolean =>
  !useSyncExternalStore(pages.subscribe, pages.get).still.has(src)

/**
 * A page of an agent in the chat, in a frame that reaches nothing (http/page-view.ts). Nobody pressed for it: it is there only
 * while it is near the screen, starts when the one before it has answered, and is gone when it stops answering.
 */
export function PageFrame({ src, title }: { src: string; title: string }) {
  const box = useRef<HTMLSpanElement>(null)
  const frame = useRef<HTMLIFrameElement>(null)
  const giveBack = useRef<() => void>(() => {})
  const unwatch = useRef<(() => void) | null>(null)
  const place = useRef<ReturnType<typeof keepPlace> | null>(null)
  const takes = useRef(0)
  const near = useNear(box)
  const { round, still } = useSyncExternalStore(pages.subscribe, pages.get)
  const start = `${round} ${src}`
  /** The start whose turn it is: after a hang no frame of the next round is there before it. */
  const [turn, setTurn] = useState<string | null>(null)
  const wanted = near && !still.has(src)
  const loads = wanted && turn === start
  const meddles = () => void (++takes.current > TAKES_MOST && pages.stop(src))
  useTakenFocus(frame, meddles, () => wentInto(frame.current))
  useEffect(() => {
    if (!wanted) return
    const back = pages.queue.ask(() => {
      pages.starts(src)
      setTurn(start)
    })
    giveBack.current = () => {
      pages.started(src)
      back()
    }
    return () => {
      unwatch.current?.()
      unwatch.current = null
      pages.gone(src)
      back()
      setTurn(null)
    }
  }, [wanted, src, start])
  useEffect(() => {
    if (!loads) return
    const timer = setTimeout(() => {
      if (!unwatch.current) pages.hangs(round)
    }, PATIENCE_MS)
    const around = keepPlace(frame.current!)
    place.current = around
    return () => {
      clearTimeout(timer)
      around.stop()
    }
  }, [loads, round])
  function loaded() {
    unwatch.current?.()
    unwatch.current = watchPage(frame.current!, {
      answers: () => giveBack.current(),
      silent: () => pages.hangs(round),
      moved() {
        place.current?.putBack()
        meddles()
      },
    })
    // The server's words in place of a page: nothing to wait for.
    if (!unwatch.current) giveBack.current()
  }
  return (
    <span ref={box} className="chat-page-box">
      {still.has(src) && <span role="status">This page was stopped.</span>}
      {loads && (
        // An origin of its own: its scripts run, and reach neither Score nor the network.
        <iframe
          ref={frame}
          title={title}
          src={src}
          sandbox="allow-scripts"
          allow="autoplay 'none'; focus-without-user-activation 'none'"
          referrerPolicy="no-referrer"
          onLoad={loaded}
        />
      )}
    </span>
  )
}
