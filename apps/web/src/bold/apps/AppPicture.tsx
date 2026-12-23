import type { AppAskResponse } from '@score/contract'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { useStream } from '../../data/query-client.ts'
import { pageOf, readData } from './app-calls.ts'
import { openChannel, type Channel, type News } from './app-channel.ts'
import * as words from './app-words.ts'
import { pictureQueue } from './picture-queue.ts'
import { pictureRuns } from './picture-runs.ts'
import { useTakenFocus } from './use-taken-focus.ts'

/** How many load at once. Those that run start one by one, so that it is known which one hangs. */
const queues = { run: pictureQueue(1), 'stand still': pictureQueue(6) }
/** A page that never ends to load gives its place to the next; one with scripts isn't waited for any more. */
const PATIENCE_MS = 10_000
const runs = pictureRuns()
const refused = async (): Promise<AppAskResponse> => ({
  status: 'refused',
  reason: words.ONLY_LOOKING,
})

export type PictureMay = 'run' | 'stand still' | 'nothing'

/**
 * An app, small, as it looks when it is open (RT.U3-9): its page with its data and its state, in the closed frame of a running app. It
 * saves nothing, every question to a model is refused, and only opening an app refreshes it. Where scripts don't run, and for one
 * that misbehaves, it is the page without scripts. It is there while it is near the screen.
 */
export function AppPicture({ id, version, may }: { id: string; version: number; may: PictureMay }) {
  const stream = useStream()
  const box = useRef<HTMLDivElement>(null)
  const frame = useRef<HTMLIFrameElement>(null)
  const channel = useRef<Channel | null>(null)
  const giveBack = useRef<() => void>(() => {})
  const [near, setNear] = useState(false)
  /** The start whose turn it is: after a hang no frame of the next round is there before it. */
  const [turn, setTurn] = useState<string | null>(null)
  const { round, still, allStill } = useSyncExternalStore(runs.subscribe, runs.get)
  const key = `${version} ${id}`
  const how = may === 'run' && (allStill || still.has(key)) ? 'stand still' : may
  const live = how === 'run'
  const start = `${round} ${how} ${key}`
  const loads = near && turn === start
  useTakenFocus(frame, () => runs.stop(key))

  useEffect(() => {
    const seen = new IntersectionObserver((entries) => setNear(entries.at(-1)!.isIntersecting), {
      rootMargin: '300px',
    })
    seen.observe(box.current!)
    return () => seen.disconnect()
  }, [])
  useEffect(() => {
    if (!near || how === 'nothing') return
    const back = queues[how].ask(() => {
      if (how === 'run') runs.starts(key)
      setTurn(start)
    })
    giveBack.current = () => {
      runs.started(key)
      back()
    }
    return () => {
      giveBack.current()
      channel.current?.close()
      channel.current = null
      setTurn(null)
    }
  }, [near, how, key, start])
  useEffect(() => {
    if (!loads) return
    const timer = setTimeout(() => {
      if (live && !channel.current) runs.hangs(round)
      else if (!live) giveBack.current()
    }, PATIENCE_MS)
    return () => clearTimeout(timer)
  }, [loads, live, round])
  useEffect(() => {
    const changed = () => channel.current?.changed()
    const ends = [
      stream.subscribe((event) => {
        if (event.type === 'app.data.changed' && event.data.id === id) changed()
      }),
      stream.onControl(({ first }) => {
        if (!first) changed()
      }),
    ]
    return () => ends.forEach((end) => end())
  }, [stream, id])

  function loaded() {
    if (!live) return giveBack.current()
    channel.current?.close()
    const entries = history.length
    const hear = (news: News) => {
      if (news.is === 'stopped') runs.stop(key)
      else if (news.is === 'silent') runs.hangs(round)
      else if (news.is === 'answering') {
        giveBack.current()
        // Entries of a page that nobody opened would lie between the person and their way back.
        if (history.length > entries) runs.stopAll()
        if (document.activeElement === frame.current) runs.stop(key)
      }
    }
    channel.current = openChannel(frame.current!, {
      ...{ read: () => readData(id), save: async () => undefined, ask: refused, news: hear },
    })
    // An answer without an app in it.
    if (!channel.current) runs.stop(key)
  }

  return (
    <div className="app-picture" ref={box} aria-hidden="true">
      {loads && (
        <iframe
          key={start}
          ref={frame}
          title=""
          tabIndex={-1}
          inert
          sandbox={live ? 'allow-scripts' : ''}
          allow=""
          referrerPolicy="no-referrer"
          src={`${pageOf(id, version)}${live ? '' : '?still=1'}`}
          onLoad={loaded}
        />
      )}
    </div>
  )
}
