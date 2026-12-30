import type { DatabaseSync } from 'node:sqlite'
import type { ScoreDb } from '../db/index.ts'
import { codingFolderOf, isCodingId } from '../engines/engine-of.ts'
import { realOf } from '../runtimes/coding/asks/files.ts'
import { folderKey } from '../workspace/agent-workspace.ts'
import { turnFolder } from './turn-folder.ts'

// In which folder a run worked, for whoever looks at its files afterwards (docs/bugs/v2.md, NEW RF-5). It is written down when the
// program starts, for the room can get another workspace, and the chat a copy, a minute later.

/** `gone`: a project that nobody finds any more, by its ref. */
export type RunPlace = { own: true } | { path: string } | { gone: string }
const OWN = { own: true } as const

const RUN = 'SELECT agent_id, room_id, parent_message_id, work_copy FROM message_runs WHERE'
interface Row {
  agent_id: string
  room_id: string
  parent_message_id: string
  work_copy: string | null
}

function placeOf(sqlite: DatabaseSync, agentId: string, row: Row | undefined): RunPlace {
  if (!row || row.agent_id !== agentId || !isCodingId(sqlite, agentId)) return OWN
  const own = codingFolderOf(sqlite, agentId)
  if (row.work_copy !== null)
    return row.work_copy === own || (own !== null && row.work_copy === realOf(own))
      ? OWN
      : { path: row.work_copy }
  // A run from before this was written down: the folder its chat has now.
  const place = { agentId, roomId: row.room_id, messageId: row.parent_message_id }
  const folder = turnFolder(sqlite, place, false)
  if (folder.path !== null) return { path: realOf(folder.path) }
  return 'left' in folder ? { gone: folder.left } : OWN
}

export const runPlace = (sqlite: DatabaseSync, agentId: string, runId: string | null): RunPlace =>
  runId === null
    ? OWN
    : placeOf(sqlite, agentId, sqlite.prepare(`${RUN} run_id = ?`).get(runId) as Row | undefined)
/** The same by the message that the run wrote. */
export const messagePlace = (sqlite: DatabaseSync, agentId: string, messageId: string): RunPlace =>
  placeOf(
    sqlite,
    agentId,
    sqlite.prepare(`${RUN} message_id = ?`).get(messageId) as Row | undefined,
  )

/** For `createAgentWorkspaces`. */
export const foldersIn =
  (db: ScoreDb | undefined) =>
  (agentId: string, name: string): ReturnType<typeof folderNamed> =>
    db ? db.read((sqlite) => folderNamed(sqlite, agentId, name)) : null

/**
 * The folder that a name of the contract (`WorkFolderSchema`) stands for. Only one that Score itself wrote down for this agent, or
 * that a project or a copy has: whatever is asked, no path comes from outside. Null: none that Score knows.
 */
export function folderNamed(
  sqlite: DatabaseSync,
  agentId: string,
  name: string,
): Exclude<RunPlace, { gone: string }> | null {
  if (name.startsWith('of:')) {
    const place = messagePlace(sqlite, agentId, name.slice(3))
    return 'gone' in place ? null : place
  }
  if (!isCodingId(sqlite, agentId)) return null
  const known = sqlite
    .prepare(
      `SELECT DISTINCT work_copy AS path FROM message_runs WHERE agent_id = ? AND work_copy IS NOT NULL
       UNION SELECT root FROM work_copies UNION SELECT path FROM workspaces`,
    )
    .all(agentId)
  for (const { path } of known) {
    const real = realOf(String(path))
    if (folderKey(real) === name) return { path: real }
  }
  return null
}
