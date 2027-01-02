import { createContext, useContext, useEffect, useEffectEvent, useRef } from 'react'
import { useTakenFocus } from '../../bold/apps/use-taken-focus.ts'
import { keepPlace } from './kept-place.ts'
import { pages } from './page-runs.ts'
import { useRun } from './use-run.ts'

/** What is told when somebody presses Escape while the keyboard is in a page: only the large view wants to know. */
export const EscapeContext = createContext<(() => void) | null>(null)

/** After a Tab, or a press in the page, the keyboard may go into it. */
const ENTERS_MS = 300
/** A browser may tell that the keyboard went before the page tells that it was pressed. */
const TOLD_MS = 100

let tabbed = -Infinity
if (typeof window !== 'undefined')
  window.addEventListener(
    'keydown',
    ({ key }) => void (tabbed = key === 'Tab' ? performance.now() : -Infinity),
    true,
  )

/**
 * A page of an agent in the chat, in a frame that reaches nothing (http/page-view.ts). It runs without a press, so the first time it
 * takes the keyboard or moves the chat by itself it is stopped.
 */
export function PageFrame({ src, title }: { src: string; title: string }) {
  const onEscape = useContext(EscapeContext)
  const box = useRef<HTMLSpanElement>(null)
  const frame = useRef<HTMLIFrameElement>(null)
  const place = useRef<ReturnType<typeof keepPlace> | null>(null)
  const pressed = useRef(-Infinity)
  const { loads, isStill, watch } = useRun(src, box)
  const mayEnter = () => performance.now() - Math.max(tabbed, pressed.current) < ENTERS_MS
  const giveBack = useTakenFocus(
    frame,
    () => pages.stop(src),
    () => {
      if (mayEnter()) return true
      if (!frame.current?.matches(':hover') || !navigator.userActivation.isActive) return false
      // It looks like a press, and only the page knows.
      setTimeout(() => {
        if (document.activeElement === frame.current && frame.current && !mayEnter()) meddles()
      }, TOLD_MS)
      return true
    },
  )
  function meddles() {
    giveBack()
    pages.stop(src)
  }
  /** The guard in the page sends its port before the page's own scripts run. */
  const port = useRef<MessagePort | null>(null)
  const isLoaded = useRef(false)
  const arrives = useEffectEvent(({ source, ports }: MessageEvent) => {
    const [theirs] = ports
    if (!theirs || !source || source !== frame.current?.contentWindow?.[0]) return
    // A page that began anew, or plays the guard.
    if (port.current) return meddles()
    port.current = theirs
    // Whether it runs is asked once it has loaded; what it does counts from the first moment.
    if (isLoaded.current) watch(theirs, says)
    else theirs.onmessage = ({ data }) => says(data)
  })
  useEffect(() => {
    if (!loads) return
    port.current = null
    isLoaded.current = false
    window.addEventListener('message', arrives)
    return () => window.removeEventListener('message', arrives)
  }, [loads])
  useEffect(() => {
    if (!loads) return
    const around = keepPlace(frame.current!)
    place.current = around
    return () => around.stop()
  }, [loads])
  function says(what: unknown) {
    if (what === 'pressed') pressed.current = performance.now()
    if (what === 'taken' && !mayEnter()) meddles()
    if (what === 'escape') onEscape?.()
    if (what === 'moved') {
      place.current?.putBack()
      meddles()
    }
  }
  return (
    <span ref={box} className="chat-page-box">
      {isStill && <span role="status">This page was stopped.</span>}
      {loads && (
        // An origin of its own: its scripts run, and reach neither Score nor the network.
        <iframe
          ref={frame}
          title={title}
          src={src}
          sandbox="allow-scripts"
          allow="autoplay 'none'; focus-without-user-activation 'none'"
          referrerPolicy="no-referrer"
          onLoad={() => {
            isLoaded.current = true
            if (port.current || !frame.current!.contentWindow?.[0]) watch(port.current, says)
          }}
        />
      )}
    </span>
  )
}
