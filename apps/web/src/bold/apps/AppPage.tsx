import type { AppDetail } from '@score/contract'
import { useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { LoadProblem } from '../../components/LoadProblem.tsx'
import { appsLink } from './app-links.ts'
import { isGone, useApp } from './apps-queries.ts'
import { AppSettings } from './AppSettings.tsx'
import { useChangeByAsking } from './ChangeByAsking.tsx'
import { RunningApp } from './RunningApp.tsx'
import { WaitingBar } from './WaitingBar.tsx'

/** One app (RT.U3-7): it runs, or its settings are shown. Never both, so no field stands beside a running app. */
export function AppPage({ id }: { id: string }) {
  const { data, error, refetch } = useApp(id)
  // Deleted in another window: what this one still knows of it runs no more.
  if (data && !isGone(error)) return <Known app={data} />
  return (
    <div className="page app-page" data-ui-page="app">
      <header className="app-head">
        <Back />
        <h1>App</h1>
      </header>
      <div className="app-under">
        {isGone(error) ? (
          <p role="status">This app isn’t here. It may have been deleted.</p>
        ) : error ? (
          <LoadProblem error={error} what="this app" onRetry={() => void refetch()} />
        ) : (
          <p role="status">Loading…</p>
        )}
      </div>
    </div>
  )
}

const Back = () => (
  <Link className="btn sm" to={appsLink()}>
    <span aria-hidden="true">←</span> Apps
  </Link>
)

function Known({ app }: { app: AppDetail }) {
  const [params] = useSearchParams()
  const settings = params.get('view') === 'settings'
  const [look, setLook] = useState<number | null>(null)
  /** The waiting version that was on the screen first, or that the person looked at last. */
  const [known, setKnown] = useState(app.waiting)
  if (known !== app.waiting && (known === null || app.waiting === null)) setKnown(app.waiting)
  const navigate = useNavigate()
  const change = useChangeByAsking(app)
  // Only while that very version waits: answered in another window, or a newer one made, the running one is back.
  const looking = look !== null && look === app.waiting
  const views = [
    ['App', appsLink(app.id), !settings],
    ['Settings', appsLink(app.id, 'settings'), settings],
  ] as const
  return (
    <div className="page app-page" data-ui-page="app">
      <header className="app-head">
        <Back />
        <h1 dir="auto">{app.name}</h1>
        <nav className="seg" aria-label="Views of the app">
          {views.map(([word, to, on]) => (
            <Link
              key={word}
              to={to}
              replace
              className={on ? 'on' : undefined}
              aria-current={on ? 'page' : undefined}
            >
              {word}
            </Link>
          ))}
        </nav>
        {change.button}
      </header>
      {change.note}
      {app.waiting !== null && (
        <WaitingBar
          key={app.waiting}
          app={app}
          n={app.waiting}
          instead={known === null || known === app.waiting ? null : known}
          looking={looking && !settings}
          onLook={(n) => {
            setLook(n)
            if (n !== null) setKnown(n)
            if (n !== null && settings) void navigate(appsLink(app.id), { replace: true })
          }}
        />
      )}
      {settings ? (
        <AppSettings app={app} />
      ) : (
        <RunningApp app={app} version={looking ? app.waiting! : app.version} />
      )}
    </div>
  )
}
