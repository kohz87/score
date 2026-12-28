import type { AppForm } from './app-model.ts'

/** A database of its own beside the app (decision 252). */
export function AppDatabase({
  form,
  needsPostgres,
  onChange,
}: {
  form: AppForm
  /** The command that brings PostgreSQL onto this computer; null: it is there. */
  needsPostgres: string | null
  onChange: (next: Partial<AppForm>) => void
}) {
  const { database } = form
  return (
    <>
      <h3>A database</h3>
      <label className="check">
        <input
          type="checkbox"
          checked={database !== null}
          onChange={(event) => onChange({ database: event.target.checked ? 'DATABASE_URL' : null })}
        />
        <span>A database beside the app: PostgreSQL</span>
      </label>
      {database !== null && (
        <>
          <p className="small">
            A new, empty one for each goal, in the same closed place. It is deleted when the goal
            ends. One that already runs on this computer is never used. The app finds it on port
            5432.
          </p>
          {needsPostgres !== null && (
            <p className="bold-lw-note" role="status">
              PostgreSQL isn’t on this computer yet. Run this yourself in a terminal:{' '}
              <code>{needsPostgres}</code>
            </p>
          )}
          <label className="bold-cs-name">
            <span className="lab">The value that gets its address</span>
            <input
              className="field bold-lw-mono"
              autoComplete="off"
              spellCheck={false}
              maxLength={64}
              value={database}
              onChange={(event) => onChange({ database: event.target.value })}
            />
          </label>
        </>
      )}
    </>
  )
}
