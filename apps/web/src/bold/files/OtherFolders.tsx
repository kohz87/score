import type { AgentSummary, WorkspaceEntry } from '@score/contract'
import { useQueries } from '@tanstack/react-query'
import { treeQuery } from '../../routes/team/workspace-queries.ts'
import { agentDisplayName } from '../bold-agents.ts'

/** Agents whose folders are looked at. */
const FOLDERS = 6

const counted = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`

/** "3 files and 1 folder"; null for nothing that a person would look for. */
export function holds(entries: readonly WorkspaceEntry[]): string | null {
  const seen = entries.filter(({ hidden }) => !hidden)
  const folders = seen.filter(({ kind }) => kind === 'dir').length
  const files = seen.length - folders
  return (
    [
      files > 0 && counted(files, 'file', 'files'),
      folders > 0 && counted(folders, 'folder', 'folders'),
    ]
      .filter(Boolean)
      .join(' and ') || null
  )
}

/** For a chat that made nothing: which of its agents have something in their folders, and the way there (RT.U1-22). */
export function OtherFolders({
  members,
  visible,
  onOpen,
}: {
  members: readonly AgentSummary[]
  visible: boolean
  onOpen: (agentId: string) => void
}) {
  const looked = members.slice(0, FOLDERS)
  const reads = useQueries({
    queries: looked.map(({ id }) => ({ ...treeQuery(id, ''), enabled: visible })),
  })
  const found = looked.flatMap((agent, index) => {
    const { data, error } = reads[index]!
    const what = data && !error ? holds(data) : null
    return what === null ? [] : [{ id: agent.id, name: agentDisplayName(agent), what }]
  })
  if (found.length === 0) return null
  return (
    <ul className="bold-files-others">
      {found.map(({ id, name, what }) => (
        <li key={id}>
          <span>
            {name}’s folder has {what}.
          </span>
          <button
            type="button"
            className="btn sm"
            aria-label={`Open ${name}’s folder`}
            onClick={() => onOpen(id)}
          >
            Open folder
          </button>
        </li>
      ))}
    </ul>
  )
}
