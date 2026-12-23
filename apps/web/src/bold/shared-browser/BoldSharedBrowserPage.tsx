import type { SharedBrowserSettings } from '@score/contract'
import { useQuery } from '@tanstack/react-query'
import { useState, type ReactNode } from 'react'
import { Link } from 'react-router'
import { LoadProblem } from '../../components/LoadProblem.tsx'
import { SharedBrowserDialog, type SharedAct } from './SharedBrowserDialog.tsx'
import { SharedBrowserOn } from './SharedBrowserOn.tsx'
import { sharedBrowserQuery } from './shared-browser-queries.ts'
import '../bold-screen.css'
import '../screens/screen-address.css'
import './shared-browser.css'

/**
 * The shared browser (prototype `browserStage`): one browser for the person and the agents, one at a time. It is off until
 * the person turns it on with the security password, in Score's own dialog.
 */
export function BoldSharedBrowserPage() {
  const settings = useQuery(sharedBrowserQuery)
  if (settings.data?.on) return <SharedBrowserOn settings={settings.data} />
  return (
    <section className="page bold-screen" aria-labelledby="bold-screen-title">
      <SharedHead
        chip={settings.data && <span className="bold-sc-chip bold-sc-chip--off">off</span>}
      />
      {settings.data ? (
        <TurnedOff settings={settings.data} />
      ) : settings.isError ? (
        <LoadProblem
          className="bold-screen-state"
          error={settings.error}
          what="the shared browser"
          gone="This Score has no shared browser."
          onRetry={() => void settings.refetch()}
        />
      ) : (
        <p className="bold-screen-state" role="status">
          Loading the shared browser…
        </p>
      )}
    </section>
  )
}

/** The head of an opened screen, as an agent's (BoldScreenHeader). */
export function SharedHead({ chip, children }: { chip?: ReactNode; children?: ReactNode }) {
  return (
    <header className="bold-screen-head">
      <Link className="btn ghost bold-screen-back" to="/b/screens" aria-label="Back to Screens">
        ← Screens
      </Link>
      <h1 id="bold-screen-title">Shared browser</h1>
      {chip}
      {children && <div className="bold-screen-actions">{children}</div>}
    </header>
  )
}

function TurnedOff({ settings }: { settings: SharedBrowserSettings }) {
  const [act, setAct] = useState<SharedAct | null>(null)
  return (
    <div className="bold-sb-turned-off">
      <h2>One browser for you and your agents</h2>
      <p>
        Sign in to a site here once, and your agents can work there with your account. They ask you
        before they open each site, and you can drive at any moment.
      </p>
      <p>Agents never type your passwords.</p>
      <div className="bold-sb-acts">
        <button type="button" className="btn primary" onClick={() => setAct('on')}>
          Turn on…
        </button>
        <button type="button" className="btn ghost" onClick={() => setAct('forget')}>
          Forget this browser…
        </button>
      </div>
      {act && (
        <SharedBrowserDialog
          act={act}
          settings={settings}
          onClose={() => setAct(null)}
          onDriving={() => undefined}
        />
      )}
    </div>
  )
}
