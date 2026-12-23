import type { AppDetail } from '@score/contract'
import { useId, useState } from 'react'
import { Link } from 'react-router'
import { useRecipeSchedules, useRepeatingJobs } from '../repeating/repeating-queries.ts'
import { agoWords, browserZone, WEEKDAY_NAMES } from '../repeating/schedule-words.ts'
import { useAppChange } from './apps-queries.ts'
import {
  ANOTHER,
  anotherTime,
  refreshOptions,
  type RefreshDay,
  type RefreshPatch,
} from './refresh-choice.ts'

/** When the data of an app is renewed. */
export function FreshCard({ app }: { app: AppDetail }) {
  const id = useId()
  const { busy, problem, save } = useAppChange(app.id)
  const jobs = useRepeatingJobs().data?.items ?? []
  const recipes = useRecipeSchedules().data?.items ?? []
  /** What the person chose, until it is saved or refused. */
  const [chosen, setChosen] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const { value, options } = refreshOptions(app.refresh, jobs, recipes, browserZone())

  async function change(refresh: RefreshPatch) {
    setSaved(false)
    const kept = await save({ refresh })
    setSaved(kept)
    return kept
  }
  async function choose(next: string) {
    setChosen(next)
    const patch = options.find((option) => option.value === next)?.patch
    if (patch) await change(patch)
    if (next !== ANOTHER) setChosen(null)
  }
  return (
    <section className="card" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`}>Keeping it fresh</h2>
      <label htmlFor={id}>
        <span className="lab">Refresh its data</span>
        <select
          id={id}
          className="field"
          disabled={busy}
          value={chosen ?? value}
          onChange={(event) => void choose(event.target.value)}
        >
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </label>
      {chosen === ANOTHER && (
        <AnotherTime
          busy={busy}
          onSave={async (refresh) => {
            if (await change(refresh)) setChosen(null)
          }}
          onCancel={() => setChosen(null)}
        />
      )}
      {problem && <p role="alert">{problem}</p>}
      {saved && !busy && <p role="status">Saved.</p>}
      <p className="app-quiet">
        A refresh is a workflow run: an agent updates the data and the app shows it. The page itself
        stays as it is.
        {typeof app.refresh === 'object' && (
          <>
            {' '}
            <Link to="/b/workflows/scheduled">See what is scheduled</Link>
          </>
        )}
      </p>
      {(app.dataAt || app.refreshProblem) && (
        <p className="app-quiet">
          {app.dataAt && `Data from ${agoWords(new Date(app.dataAt), new Date())}. `}
          {app.refreshProblem && `The last refresh failed: ${app.refreshProblem}`}
        </p>
      )}
    </section>
  )
}

function AnotherTime({
  busy,
  onSave,
  onCancel,
}: {
  busy: boolean
  onSave: (refresh: RefreshPatch) => Promise<void>
  onCancel: () => void
}) {
  const id = useId()
  const [day, setDay] = useState<RefreshDay>('daily')
  const [time, setTime] = useState('08:00')
  const refresh = anotherTime(day, time, browserZone())
  return (
    <form
      className="app-fields"
      onSubmit={(event) => {
        event.preventDefault()
        if (refresh) void onSave(refresh)
      }}
    >
      <label htmlFor={`${id}-day`}>
        <span className="lab">Day</span>
        <select
          id={`${id}-day`}
          className="field"
          value={day}
          onChange={(event) => setDay(event.target.value as RefreshDay)}
        >
          <option value="daily">Every day</option>
          <option value="weekdays">Weekdays</option>
          {WEEKDAY_NAMES.map((name, index) => (
            <option key={name} value={index}>
              {name}
            </option>
          ))}
        </select>
      </label>
      <label htmlFor={`${id}-time`}>
        <span className="lab">Time</span>
        <input
          id={`${id}-time`}
          className="field"
          type="time"
          required
          value={time}
          onChange={(event) => setTime(event.target.value)}
        />
      </label>
      <div className="app-acts">
        <button type="submit" className="btn primary" disabled={busy || !refresh}>
          Save
        </button>
        <button type="button" className="btn ghost" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  )
}
