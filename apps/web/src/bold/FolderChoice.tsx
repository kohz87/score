import { useState } from 'react'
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
  return (
    <>
      <label>
        <span className="lab">Folder</span>
        <select
          className="field"
          value={typing ? OTHER : value === undefined ? OWN : value === null ? NONE : value}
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
      {typing && (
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
