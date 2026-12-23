import { useState } from 'react'
import { FOLDER_RIGHTS, FOLDER_WARNING } from './agent-page/place-model.ts'
import { useSharedWorkspaces } from './workspaces-queries.ts'

/** Where a new agent works: undefined is a new folder of its own, null none, a text the path of another. */
export type FolderPick = string | null | undefined

const OWN = 'own'
const NONE = 'none'
const OTHER = 'other'

/** The folder of an agent that is being made (RT.U1-21). */
export function FolderChoice({
  value,
  onChange,
}: {
  value: FolderPick
  onChange: (value: FolderPick) => void
}) {
  const shared = useSharedWorkspaces()
  const [typing, setTyping] = useState(false)
  const folders = shared.data ?? []
  // A typed path is still one when the field comes back, for example after the engine was changed and changed back.
  const other = typeof value === 'string' && (typing || !folders.some(({ path }) => path === value))
  return (
    <>
      <label>
        <span className="lab">Folder</span>
        <select
          className="field"
          value={other ? OTHER : value === undefined ? OWN : value === null ? NONE : value}
          onChange={({ target }) => {
            const picked = target.value
            setTyping(picked === OTHER)
            if (picked === OWN) onChange(undefined)
            else if (picked === NONE) onChange(null)
            else onChange(picked === OTHER ? '' : picked)
          }}
        >
          <option value={OWN}>A new folder of its own</option>
          {folders.map(({ id, name, path }) => (
            <option key={id} value={path}>
              {name}
            </option>
          ))}
          <option value={OTHER}>Another folder…</option>
          <option value={NONE}>No folder: no commands and no files</option>
        </select>
      </label>
      {other && (
        <label>
          <span className="lab">Path of the folder</span>
          <input
            className="field mono"
            placeholder="/home/you/project"
            maxLength={4096}
            autoComplete="off"
            spellCheck={false}
            value={value ?? ''}
            onChange={(event) => onChange(event.target.value)}
          />
        </label>
      )}
    </>
  )
}

/** What it may do there without asking (RT.U1-24a). It stands in sight also while the folder itself is under More options. */
export function FolderRights({ value }: { value: FolderPick }) {
  if (value === null) return null
  return (
    <div className="coding-reach small muted" data-protected="block" role="note">
      <p>{FOLDER_RIGHTS}</p>
      {value !== undefined && <p>{FOLDER_WARNING}</p>}
    </div>
  )
}
