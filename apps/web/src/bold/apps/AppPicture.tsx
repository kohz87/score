import { useEffect, useRef, useState } from 'react'
import { pageOf } from './app-calls.ts'
import { pictureQueue } from './picture-queue.ts'

const AT_ONCE = 6
/** A page that never ends to load gives its place to the next. */
const PATIENCE_MS = 10_000
const queue = pictureQueue(AT_ONCE)

/**
 * The page of an app, small and still (RT.U3-7). It is the page without its scripts, in a frame that may run none, so a
 * grid of apps starts nothing and costs nothing. It is there while it is in view.
 */
export function AppPicture({ id, version }: { id: string; version: number }) {
  const box = useRef<HTMLDivElement>(null)
  const giveBack = useRef<() => void>(() => {})
  const [near, setNear] = useState(false)
  const [loads, setLoads] = useState(false)

  useEffect(() => {
    const seen = new IntersectionObserver((entries) => setNear(entries.at(-1)!.isIntersecting), {
      rootMargin: '300px',
    })
    seen.observe(box.current!)
    return () => seen.disconnect()
  }, [])
  useEffect(() => {
    if (!near) return
    const back = queue.ask(() => setLoads(true))
    giveBack.current = back
    return () => {
      back()
      setLoads(false)
    }
  }, [near, id, version])
  useEffect(() => {
    if (!loads) return
    const timer = setTimeout(() => giveBack.current(), PATIENCE_MS)
    return () => clearTimeout(timer)
  }, [loads])

  return (
    <div className="app-picture" ref={box} aria-hidden="true">
      {near && loads && (
        <iframe
          title=""
          tabIndex={-1}
          inert
          sandbox=""
          allow=""
          referrerPolicy="no-referrer"
          src={`${pageOf(id, version)}?still=1`}
          onLoad={() => giveBack.current()}
        />
      )}
    </div>
  )
}
