import type { ProgramDraft } from './program-model.ts'

/** The folders of a person that a program may see, one by one. It can only read there until the person says otherwise. */
export function ProgramFolders({
  folders,
  onChange,
}: {
  folders: ProgramDraft['folders']
  onChange: (folders: ProgramDraft['folders']) => void
}) {
  const next = Math.max(-1, ...folders.map(({ key }) => key)) + 1
  const set = (key: number, part: { path?: string; write?: boolean }) =>
    onChange(folders.map((one) => (one.key === key ? { ...one, ...part } : one)))
  return (
    <fieldset className="bold-program-set">
      <legend className="lab">Your folders it may see</legend>
      {folders.length === 0 && (
        <p className="small muted">None. It has an empty folder of its own, up to 1 GB.</p>
      )}
      {folders.map(({ key, path, write }, at) => (
        <div key={key} className="bold-program-row">
          <input
            className="field mono"
            aria-label={`Folder ${at + 1}`}
            placeholder="~/notes"
            maxLength={1024}
            autoCapitalize="off"
            spellCheck={false}
            value={path}
            onChange={(event) => set(key, { path: event.target.value })}
          />
          <label className="check">
            <input
              type="checkbox"
              checked={write}
              onChange={(event) => set(key, { write: event.target.checked })}
            />
            May change files there
          </label>
          <button
            type="button"
            className="btn sm ghost"
            aria-label={`Remove folder ${at + 1}`}
            onClick={() => onChange(folders.filter((one) => one.key !== key))}
          >
            Remove
          </button>
        </div>
      ))}
      <button
        type="button"
        className="btn sm ghost"
        disabled={folders.length >= 8}
        onClick={() => onChange([...folders, { key: next, path: '', write: false }])}
      >
        <span aria-hidden="true">+</span> Add a folder
      </button>
    </fieldset>
  )
}
