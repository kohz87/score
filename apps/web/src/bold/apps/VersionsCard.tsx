import type { AppDetail, AppVersion } from '@score/contract'
import { useId, useState } from 'react'
import { focusBack, MoveFrame } from '../move-from-hermes/MoveFrame.tsx'
import { agoWords } from '../repeating/schedule-words.ts'
import { quoted } from './app-words.ts'
import { useAppChange } from './apps-queries.ts'

const AT_FIRST = 5

const STATE = { waiting: 'waits for you', declined: 'not used', accepted: '' } as const

/** Every version of an app: going back makes a new one with the old text, so nothing is lost (U3-3b). */
export function VersionsCard({ app }: { app: AppDetail }) {
  const id = useId()
  const { busy, problem, send } = useAppChange(app.id)
  const [all, setAll] = useState(false)
  const [going, setGoing] = useState<number | null>(null)
  const newest = app.versions[0]!.n
  const runs = app.versions.find(({ n }) => n === app.version)
  const first = app.versions.slice(0, AT_FIRST)
  const shown = all ? app.versions : first.concat(runs && !first.includes(runs) ? runs : [])

  const back = (n: number) =>
    send({
      ...{ method: 'POST', rest: `/versions/${n}/restore` },
      // After a lost answer: a newer one runs, and it says where it is from.
      done: (now) => now.version > newest && now.versions.some((one) => one.n === now.version && one.note === `Back to version ${n}`), // prettier-ignore
    })
  const drop = (n: number) =>
    send({
      ...{ method: 'DELETE', rest: `/versions/${n}` },
      done: (now) => now.versions.every((one) => one.n !== n),
    })
  const line = ({ n, by, at, note, state }: AppVersion) => (
    <li key={n}>
      <div className="app-version-words">
        <b>
          Version {n}
          {n === app.version ? ' · now' : STATE[state] && ` · ${STATE[state]}`}
        </b>
        <span className="app-quiet" dir="auto">
          {[
            by.kind === 'person' ? 'You' : by.name,
            agoWords(new Date(at), new Date()),
            // “Back to version 2” is Score's own word, and only of a person's.
            by.kind === 'agent' && note ? quoted(note) : note,
          ]
            .filter(Boolean)
            .join(' · ')}
        </span>
      </div>
      <div className="app-acts">
        {n !== app.version && state !== 'waiting' && (
          <button type="button" className="btn sm" disabled={busy} onClick={() => void back(n)}>
            Go back to version {n}
          </button>
        )}
        {n !== app.version && n !== newest && (
          <button
            type="button"
            className="btn sm ghost"
            disabled={busy}
            aria-label={`Delete version ${n}`}
            onClick={() => setGoing(n)}
          >
            Delete
          </button>
        )}
      </div>
    </li>
  )
  const close = () => {
    setGoing(null)
    focusBack(`${id}-title`)
  }
  return (
    <section className="card" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`}>Versions</h2>
      {problem && <p role="alert">{problem}</p>}
      <ul className="app-versions">{shown.map(line)}</ul>
      {!all && shown.length < app.versions.length && (
        <button type="button" className="btn sm app-start" onClick={() => setAll(true)}>
          Show all {app.versions.length} versions
        </button>
      )}
      {going !== null && (
        <MoveFrame
          title={`Delete version ${going}?`}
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
                onClick={() => void drop(going).then(close)}
              >
                {busy ? 'Deleting…' : 'Delete version'}
              </button>
            </>
          }
        >
          <p>You can’t go back to it afterwards. The app itself and its other versions stay.</p>
        </MoveFrame>
      )}
    </section>
  )
}
