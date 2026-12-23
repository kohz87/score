import { AppRefreshResponseSchema, type AppDetail } from '@score/contract'
import { useEffect, useRef, useState } from 'react'
import { AgentGlyph } from '../../components/AgentGlyph.tsx'
import { apiFetch } from '../../data/api.ts'
import { useStreamQuery } from '../../data/query-client.ts'
import { agentsQuery } from '../../routes/chat/queries.ts'
import { agoWords } from '../repeating/schedule-words.ts'
import { AppFrame } from './AppFrame.tsx'
import { APP_PAUSED } from './app-words.ts'
import { appPath, LOST, refusalOf, useReadAgain } from './apps-queries.ts'

/** Why the buttons of an app do nothing in this browser (contract section 29). */
export function scriptsWords(scripts: AppDetail['scripts'], secure: boolean): string | null {
  if (scripts.run) return null
  return scripts.reason === 'other' && !secure
    ? 'This app’s buttons work over HTTPS, or on the computer Score runs on.'
    : `This app’s buttons work in Chrome or Edge ${scripts.needs} or newer.`
}

/** The one place where an app runs, so there is never more than one (RT.U3-7). No text field stands beside it (U3-4f). */
export function RunningApp({ app, version }: { app: AppDetail; version: number }) {
  const looking = version !== app.version
  const { id, name, refresh, dataAt, refreshProblem, paused } = app
  const [asking, setAsking] = useState(false)
  const [why, setWhy] = useState<string | null>(null)
  /** The data there was when the person asked for new data; undefined when they didn't. */
  const [askedAt, setAskedAt] = useState<string | null>()
  const readAgain = useReadAgain(id)
  const opened = useRef(false)

  // A person opened it: once, whatever is read or drawn again.
  const onOpen = refresh === 'on_open'
  useEffect(() => {
    if (opened.current || !onOpen) return
    opened.current = true
    // What goes wrong is told by `refreshProblem`; the app has its last data.
    startRefresh(id, 'opened').catch(() => undefined)
  }, [id, onOpen])

  async function renew() {
    setAsking(true)
    setWhy(null)
    try {
      const answer = await startRefresh(id, 'asked')
      if (!answer.started) return setWhy(answer.reason)
      // What went wrong before is over: the app says so when it is read again.
      await readAgain()
      setAskedAt(dataAt)
    } catch (failure) {
      setWhy(refusalOf(failure) ?? LOST)
    } finally {
      setAsking(false)
    }
  }
  // The server's own sentence: it says itself what failed.
  const bad = why ?? (paused ? null : refreshProblem)
  const still = scriptsWords(app.scripts, window.isSecureContext)
  return (
    <AppFrame
      {...{ id, name, version, looking }}
      runs={app.scripts.run}
      about={
        <div className="app-run-about">
          <Maker app={app} version={version} />
          {dataAt && <span>Data from {agoWords(new Date(dataAt), new Date())}</span>}
          {still && <span>{still}</span>}
          {paused && (
            <span role="status">
              <b>Paused</b> {APP_PAUSED}
            </span>
          )}
          {bad && (
            <span className="app-run-bad" role={why ? 'alert' : undefined}>
              {bad}
            </span>
          )}
          {!bad && askedAt === dataAt && (
            <span role="status">Asked for new data. It shows here when it is there.</span>
          )}
        </div>
      }
      tools={
        refresh !== 'never' && (
          <button type="button" className="btn sm" disabled={asking} onClick={() => void renew()}>
            Refresh
          </button>
        )
      }
    />
  )
}

const startRefresh = async (id: string, why: 'opened' | 'asked') =>
  AppRefreshResponseSchema.parse(
    await apiFetch(appPath(id, '/refresh'), { method: 'POST', body: JSON.stringify({ why }) }),
  )

function Maker({ app, version }: { app: AppDetail; version: number }) {
  const agents = useStreamQuery(agentsQuery).data ?? []
  const { madeBy } = app
  const agent = agents.find((one) => one.id === madeBy?.id)
  return (
    <b>
      {madeBy ? 'App by ' : 'App'}
      {agent && <AgentGlyph agent={agent} size="xs" bare decorative />}
      {madeBy && <span dir="auto">{madeBy.name}</span>}
      {version !== app.version && <span> · version {version}</span>}
    </b>
  )
}
