import type { SandboxStatus, ScreensStatus } from '@score/contract'
import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { Link } from 'react-router'
import { LoadProblem } from '../../components/LoadProblem.tsx'
import { SHARED_BROWSER_LINK } from '../bold-links.ts'
import { screensStatusQuery } from './shared-browser-queries.ts'

const SHOWN = 6

/** Settings › Computer, "Screens": whether an agent can have one here, how many are on, and which hosts they reached. */
export function ComputerScreens({
  desk,
  desktop,
}: {
  desk: SandboxStatus['desk'] | undefined
  /** Absent: an older server. */
  desktop?: SandboxStatus['desktop']
}) {
  const screens = useQuery(screensStatusQuery)
  const { on, max, reached } = screens.data ?? {}
  return (
    <section className="card" aria-labelledby="computer-screens">
      <h3 id="computer-screens">Screens</h3>
      <p className="muted">
        An agent with “Browser” or “Desktop” on its page works on a screen of its own, in a box that
        can’t reach your files, your sign-ins or your local network.
      </p>
      <ul className="bold-computer-screens">
        <li>
          <span>
            <b>Screens of Score’s own agents</b>
            {on !== undefined && (
              <span className="small muted">
                {on} of at most {max} on now.
              </span>
            )}
            {desk && !desk.ready && (
              <span className="small">
                {desk.reason ?? 'Score can’t say why.'} Until then, no screen turns on. Fix what it
                says, then check again.
              </span>
            )}
          </span>
          {desk && (
            <span className="bold-state-chip" data-tone={desk.ready ? 'ok' : 'warn'}>
              {desk.ready ? 'Ready' : 'Can’t turn on'}
            </span>
          )}
        </li>
        {desktop && (
          <li>
            <span>
              <b>Linux desktops</b>
              <span className="small muted">For any program. Cua Driver operates them.</span>
              {!desktop.ready && (
                <span className="small">{desktop.reason ?? 'Score can’t say why.'}</span>
              )}
            </span>
            <span className="bold-state-chip" data-tone={desktop.ready ? 'ok' : 'warn'}>
              {desktop.ready ? 'Ready' : 'Can’t turn on'}
            </span>
          </li>
        )}
        <li>
          <span>
            <b>Shared browser</b>
            <span className="small muted">One browser for you and your agents.</span>
          </span>
          <Link className="btn sm" to={SHARED_BROWSER_LINK}>
            Open
          </Link>
        </li>
      </ul>
      <h4 id="computer-reached">What the screens reached</h4>
      {screens.isPending && <p role="status">Loading…</p>}
      {screens.isError && !screens.data && (
        <LoadProblem
          error={screens.error}
          what="what the screens reached"
          gone="This Score has no screens."
          onRetry={() => void screens.refetch()}
        />
      )}
      {reached?.length === 0 && <p className="muted">Nothing since Score started.</p>}
      {reached?.map((one) => (
        <Reached key={one.agentId ?? ''} screen={one} />
      ))}
      {(reached?.length ?? 0) > 0 && (
        <p className="small muted">Since Score started. Only the names of sites, no pages.</p>
      )}
    </section>
  )
}

function Reached({ screen: { name, hosts } }: { screen: ScreensStatus['reached'][number] }) {
  const [all, setAll] = useState(false)
  return (
    <div className="bold-computer-reached">
      <b>{name}</b>
      <ul aria-label={`Sites ${name} reached`}>
        {hosts.slice(0, all ? undefined : SHOWN).map(({ host, times }) => (
          <li key={host}>
            <bdi dir="ltr">{host}</bdi> <small className="muted">{times}×</small>
          </li>
        ))}
      </ul>
      {hosts.length > SHOWN && (
        <button type="button" className="link" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? 'Show fewer' : `Show all ${hosts.length}`}
        </button>
      )}
    </div>
  )
}
