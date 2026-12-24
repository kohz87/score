import type { ProgramVariable } from './program-model.ts'

/** Names with values for a program's environment. A stored value is never shown; an empty field keeps it. */
export function ProgramVariables({
  env,
  onChange,
}: {
  env: ProgramVariable[]
  onChange: (env: ProgramVariable[]) => void
}) {
  const next = Math.max(-1, ...env.map(({ key }) => key)) + 1
  const set = (key: number, part: Partial<ProgramVariable>) =>
    onChange(env.map((one) => (one.key === key ? { ...one, ...part } : one)))
  return (
    <fieldset className="bold-program-set">
      <legend className="lab">Variables, for keys and settings</legend>
      {env.map(({ key, name, stored }, at) => (
        <div key={key} className="bold-program-row">
          <input
            className="field mono"
            aria-label={`Name of variable ${at + 1}`}
            placeholder="API_TOKEN"
            maxLength={128}
            autoCapitalize="off"
            spellCheck={false}
            value={name}
            // The stored value belongs to its name.
            onChange={(event) => set(key, { name: event.target.value, stored: false })}
          />
          <input
            className="field"
            type="password"
            aria-label={`Value of variable ${at + 1}`}
            placeholder={stored ? 'Stored. Empty: keep it' : 'Value'}
            maxLength={8192}
            autoComplete="off"
            onChange={(event) => set(key, { value: event.target.value })}
          />
          <button
            type="button"
            className="btn sm ghost"
            aria-label={`Remove variable ${at + 1}`}
            onClick={() => onChange(env.filter((one) => one.key !== key))}
          >
            Remove
          </button>
        </div>
      ))}
      <button
        type="button"
        className="btn sm ghost"
        disabled={env.length >= 32}
        onClick={() => onChange([...env, { key: next, name: '', value: '', stored: false }])}
      >
        <span aria-hidden="true">+</span> Add a variable
      </button>
      {env.length > 0 && (
        <p className="small muted">
          Values are stored encrypted on the Score server and never shown again.
        </p>
      )}
    </fieldset>
  )
}
