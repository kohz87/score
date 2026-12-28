import { WORK_APP_COMMAND_MAX, WORK_APP_PREPARE_MAX } from '@score/contract'
import { nextKey, type AppCommand, type AppForm } from './app-model.ts'

/** What is there before the app starts: a database of its own, and the commands that fill it or build the app (decision 252). */
export function AppBefore({
  form,
  needsPostgres,
  onChange,
}: {
  form: AppForm
  /** The command that brings PostgreSQL onto this computer; null: it is there. */
  needsPostgres: string | null
  onChange: (next: Partial<AppForm>) => void
}) {
  const { database, prepare } = form
  const set = (key: number, next: Partial<AppCommand>) =>
    onChange({ prepare: prepare.map((one) => (one.key === key ? { ...one, ...next } : one)) })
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
            ends. One that already runs on this computer is never used.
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
      <h3>Before it starts</h3>
      <p className="small">
        Commands that run one after the other each time, such as <code>npx prisma generate</code> or{' '}
        <code>npm run build</code>. Each has 10 minutes.
      </p>
      {prepare.length > 0 && (
        <ol className="bold-cs-values bold-cs-commands">
          {prepare.map(({ key, command, onlyNew }, at) => (
            <li key={key}>
              <input
                className="field bold-lw-mono"
                aria-label={`Command ${at + 1} before it starts`}
                autoComplete="off"
                spellCheck={false}
                maxLength={WORK_APP_COMMAND_MAX}
                value={command}
                onChange={(event) => set(key, { command: event.target.value })}
              />
              <button
                type="button"
                className="btn ghost sm"
                aria-label={`Remove ${command || 'this command'}`}
                onClick={() => onChange({ prepare: prepare.filter((one) => one.key !== key) })}
              >
                Remove
              </button>
              {database !== null && (
                <label className="check">
                  <input
                    type="checkbox"
                    checked={onlyNew}
                    onChange={(event) => set(key, { onlyNew: event.target.checked })}
                  />
                  <span>Only with a new database</span>
                </label>
              )}
            </li>
          ))}
        </ol>
      )}
      {prepare.length < WORK_APP_PREPARE_MAX && (
        <div>
          <button
            type="button"
            className="btn sm"
            onClick={() =>
              onChange({
                prepare: [...prepare, { key: nextKey(prepare), command: '', onlyNew: false }],
              })
            }
          >
            Add a command
          </button>
        </div>
      )}
    </>
  )
}
