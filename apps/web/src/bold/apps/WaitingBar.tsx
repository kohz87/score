import type { AppDetail } from '@score/contract'
import { useAppChange } from './apps-queries.ts'

/** An agent has made a version: nothing runs it before the person has said yes (U3-3a). */
export function WaitingBar({
  app,
  n,
  looking,
  onLook,
}: {
  app: AppDetail
  /** The version that this bar speaks of, and that its buttons answer. */
  n: number
  looking: boolean
  /** Null: back to the running version. */
  onLook: (n: number | null) => void
}) {
  const { busy, problem, send } = useAppChange(app.id)
  const made = app.versions.find((version) => version.n === n)
  const by = made?.by.kind === 'agent' ? made.by.name : 'Someone'
  const decide = async (what: 'accept' | 'decline') => {
    const state = what === 'accept' ? 'accepted' : 'declined'
    const done = (now: AppDetail) => now.versions.some((one) => one.n === n && one.state === state)
    if (await send({ method: 'POST', rest: `/versions/${n}/${what}`, done })) onLook(null)
  }
  return (
    <section className="app-waiting" data-protected="flex" aria-label={`Version ${n}`}>
      <div className="app-waiting-words">
        <p>
          <b dir="auto">{by}</b> made version {n}
        </p>
        <p className="app-waiting-note" dir="auto">
          {looking
            ? 'You are looking at it. It saves nothing and asks no model until you use it.'
            : made?.note || `Version ${app.version} runs until you use the new one.`}
        </p>
        {problem && <p role="alert">{problem}</p>}
      </div>
      <div className="app-waiting-acts">
        <button type="button" className="btn sm" onClick={() => onLook(looking ? null : n)}>
          {looking ? `Back to version ${app.version}` : 'Look at it'}
        </button>
        <button
          type="button"
          className="btn sm primary"
          disabled={busy}
          onClick={() => void decide('accept')}
        >
          Use it
        </button>
        <button
          type="button"
          className="btn sm"
          disabled={busy}
          onClick={() => void decide('decline')}
        >
          No
        </button>
      </div>
    </section>
  )
}
