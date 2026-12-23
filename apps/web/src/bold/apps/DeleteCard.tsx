import type { AppDetail } from '@score/contract'
import { useId, useState } from 'react'
import { useNavigate } from 'react-router'
import { focusBack, MoveFrame } from '../move-from-hermes/MoveFrame.tsx'
import { appsLink } from './app-links.ts'
import { LOST, refusalOf, useDeleting } from './apps-queries.ts'
import type { Deleted } from './AppsPage.tsx'

/** Asks first; the grid then offers "Undo". */
export function DeleteCard({ app: { id, name, refresh } }: { app: AppDetail }) {
  const button = useId()
  const navigate = useNavigate()
  const { remove } = useDeleting()
  const [asking, setAsking] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const close = () => {
    setAsking(false)
    setProblem(null)
    focusBack(button)
  }
  async function go() {
    setBusy(true)
    setProblem(null)
    try {
      await remove(id)
      const state: Deleted = { deletedApp: { id, name } }
      void navigate(appsLink(), { replace: true, state })
    } catch (failure) {
      setProblem(refusalOf(failure) ?? LOST)
      setBusy(false)
    }
  }
  return (
    <section className="card" aria-labelledby={`${button}-title`}>
      <h2 id={`${button}-title`}>Delete this app</h2>
      <p className="app-quiet">
        It goes with its versions, its data and what you did in it. You can bring it back for 30
        days. The page in the chat stays.
      </p>
      <button
        type="button"
        id={button}
        className="btn danger app-start"
        onClick={() => setAsking(true)}
      >
        Delete app
      </button>
      {asking && (
        <MoveFrame
          title={`Delete “${name}”?`}
          onClose={busy ? undefined : close}
          foot={
            <>
              <button type="button" className="btn ghost" disabled={busy} onClick={close}>
                Keep it
              </button>
              <button
                type="button"
                className="btn danger"
                disabled={busy}
                onClick={() => void go()}
              >
                {busy ? 'Deleting…' : 'Delete app'}
              </button>
            </>
          }
        >
          <p>
            Its versions, its data and what you did in it go too.
            {typeof refresh === 'object' && ' It is no longer refreshed.'} The next page offers to
            undo it.
          </p>
          {problem && <p role="alert">{problem}</p>}
        </MoveFrame>
      )}
    </section>
  )
}
