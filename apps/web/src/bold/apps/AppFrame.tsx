import type { AppAskResponse } from '@score/contract'
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { useStream } from '../../data/query-client.ts'
import { askModel, pageOf, readData, saveState } from './app-calls.ts'
import { openChannel, type Channel, type News } from './app-channel.ts'
import * as words from './app-words.ts'
import { useScoreAsks } from './use-score-asks.ts'
import './app-frame.css'

interface Props {
  id: string
  name: string
  version: number
  /** Whether its scripts run in this browser (`AppDetail.scripts`). If not, it is a still page and nobody listens to it. */
  runs: boolean
  /** A version nobody has accepted yet: it gets the data, but it saves nothing and asks nobody. */
  looking?: boolean
  /** What Score says of it in its own row, and what one can do there. */
  about?: ReactNode
  tools?: ReactNode
}

/** A running app (RT.U3-4), under a row of Score's own that it can't reach. Another app, version or start is a new
 *  frame, and so is one that was only looked at and is used now: its channel saved nothing (U3-9c). */
export function AppFrame(props: Props) {
  const [start, setStart] = useState(0)
  return (
    <OneRun
      key={`${start} ${props.version} ${props.looking ? 'looks' : 'runs'} ${props.id}`}
      {...props}
      onRestart={() => setStart(start + 1)}
    />
  )
}

type Phase = 'loading' | 'running' | 'silent' | 'not loaded' | 'stopped'
const refused = async (): Promise<AppAskResponse> => ({
  status: 'refused',
  reason: words.ONLY_LOOKING,
})

function OneRun({
  id,
  name,
  version,
  runs,
  looking,
  about,
  tools,
  onRestart,
}: Props & { onRestart(): void }) {
  const stream = useStream()
  const box = useRef<HTMLDivElement>(null)
  const frame = useRef<HTMLIFrameElement>(null)
  const channel = useRef<Channel | null>(null)
  const [phase, setPhase] = useState<Phase>('loading')
  const [why, setWhy] = useState('')
  /** What went wrong beside it, while the app runs on. */
  const [lost, setLost] = useState({ save: false, data: false })
  const { asks, away } = useScoreAsks(box)

  useEffect(() => {
    const changed = () => channel.current?.changed()
    const leaves = () => channel.current?.flush()
    const ends = [
      stream.subscribe((event) => {
        if (event.type === 'app.data.changed' && event.data.id === id) changed()
      }),
      // What happened without a connection isn't told again.
      stream.onControl(({ first }) => {
        if (!first) changed()
      }),
    ]
    window.addEventListener('pagehide', leaves)
    return () => {
      ends.forEach((end) => end())
      window.removeEventListener('pagehide', leaves)
      channel.current?.close()
      channel.current = null
    }
  }, [stream, id])

  useEffect(() => {
    if (phase !== 'loading' || away) return
    const timer = setTimeout(() => setPhase('silent'), words.LOAD_WITHIN_MS)
    return () => clearTimeout(timer)
  }, [phase, away])

  // What the app said before it went still counts. It starts again when Score is done.
  useLayoutEffect(() => {
    if (!away) return
    channel.current?.close()
    channel.current = null
    return () => setPhase((now) => (now === 'stopped' ? now : 'loading'))
  }, [away])

  function hear(news: News) {
    if (news.is === 'stopped') {
      setWhy(words.STOPPED[news.for])
      setPhase('stopped')
    } else if (news.is === 'silent') setPhase('silent')
    else if (news.is === 'answering') setPhase('running')
    else if (news.is === 'saved' || news.is === 'not saved')
      setLost((now) => ({ ...now, save: news.is === 'not saved' }))
    else setLost((now) => ({ ...now, data: news.is === 'not given' }))
  }
  function loaded() {
    channel.current?.close()
    channel.current = null
    if (!runs) return setPhase(frame.current?.contentWindow?.[0] ? 'running' : 'not loaded')
    channel.current = openChannel(frame.current!, {
      read: () => readData(id),
      save: looking ? async () => undefined : (state, leaving) => saveState(id, state, leaving),
      ask: looking ? refused : (prompt) => askModel(id, version, prompt),
      news: hear,
    })
    setPhase(channel.current ? 'running' : 'not loaded')
  }

  const troubles = {
    loading: 'Loading…',
    running: [lost.save && words.NOT_SAVED, lost.data && words.NOT_GIVEN].filter(Boolean).join(' '),
    silent: words.SILENT,
    'not loaded': words.NOT_LOADED,
    stopped: why,
  }
  const gone = phase === 'stopped' || phase === 'not loaded'
  return (
    <section className="app-run" aria-label={`App ${name}`}>
      <div className="app-run-row" data-protected="flex">
        {about}
        <p role="status">{away && !gone ? '' : troubles[phase]}</p>
        {tools}
        <button type="button" className="btn sm" onClick={onRestart}>
          {phase === 'silent' ? 'Load it again' : 'Restart'}
        </button>
      </div>
      <div className="app-run-box" ref={box}>
        {!gone && !away && (
          <iframe
            ref={frame}
            title={name}
            sandbox="allow-scripts"
            allow=""
            referrerPolicy="no-referrer"
            src={pageOf(id, version)}
            inert={asks}
            onLoad={loaded}
          />
        )}
        {asks && !gone && <p className="app-run-cover">{away ? words.AWAY : words.COVERED}</p>}
      </div>
    </section>
  )
}
