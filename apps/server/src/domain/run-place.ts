import type { DatabaseSync } from 'node:sqlite'
import type { ScoreDb } from '../db/index.ts'
import { codingFolderOf, isCodingId, isCodingRuntime } from '../engines/engine-of.ts'
import { realOf } from '../runtimes/coding/asks/files.ts'
import { folderKey } from '../workspace/agent-workspace.ts'
import { engineBefore } from './engine-change/points.ts'
import { turnFolder } from './turn-folder.ts'

// In which folder a run worked, for whoever looks at its files afterwards (docs/bugs/v2.md, NEW RF-5). It is written down when the
// program starts, for the room can get another workspace, and the chat a copy, a minute later.

/** `gone`: a project that nobody finds any more, by its ref. `unknown`: nothing says where; never taken for the own folder (NEW RF-10). */
export type RunPlace = { own: true } | { path: string } | { gone: string } | { unknown: true }
const OWN = { own: true } as const
const UNKNOWN = { unknown: true } as const

const RUN = 'SELECT agent_id, room_id, parent_message_id, work_copy FROM message_runs WHERE'
interface Row {
  agent_id: string
  room_id: string
  parent_message_id: string
  work_copy: string | null
}

/** The folder that is the agent's own now, whatever runs it. Null: nobody wrote one down. */
function ownFolder(sqlite: DatabaseSync, agentId: string): string | null {
  if (isCodingId(sqlite, agentId)) return codingFolderOf(sqlite, agentId)
  const row = sqlite.prepare('SELECT workspace FROM agent_profiles WHERE id = ?').get(agentId)
  return row?.['workspace'] == null ? null : String(row['workspace'])
}

function placeOf(sqlite: DatabaseSync, agentId: string, row: Row): RunPlace {
  if (row.agent_id !== agentId) return UNKNOWN
  // Written down by the program that ran then; the agent may have another engine or folder now.
  if (row.work_copy !== null) {
    const own = ownFolder(sqlite, agentId)
    return own !== null && row.work_copy === realOf(own) ? OWN : { path: row.work_copy }
  }
  const place = { agentId, roomId: row.room_id, messageId: row.parent_message_id }
  // No other engine works in another folder than the agent's own.
  const before = engineBefore(sqlite, place)
  if (!(before === null ? isCodingId(sqlite, agentId) : isCodingRuntime(before))) return OWN
  // A run from before this was written down: the folder its chat has now.
  const folder = turnFolder(sqlite, place, false)
  if (folder.path !== null) return { path: realOf(folder.path) }
  return 'left' in folder ? { gone: folder.left } : OWN
}

/** A run without a turn of a chat works in the agent's own folder. */
export const runPlace = (sqlite: DatabaseSync, agentId: string, runId: string | null): RunPlace =>
  byRow(sqlite, agentId, `${RUN} run_id = ?`, runId) ?? OWN
/** The same by the message that the run wrote. */
export const messagePlace = (sqlite: DatabaseSync, agentId: string, messageId: string): RunPlace =>
  byRow(sqlite, agentId, `${RUN} message_id = ?`, messageId) ??
  withoutRun(sqlite, agentId, messageId)

function byRow(sqlite: DatabaseSync, agentId: string, sql: string, id: string | null) {
  const row = id === null ? undefined : (sqlite.prepare(sql).get(id) as Row | undefined)
  return row && placeOf(sqlite, agentId, row)
}
/**
 * A message that no run wrote as its reply, such as one an agent posted in between. Nothing says where a coding agent was then; only
 * a file that goes along was looked for in its own folder (`mcp/handlers/tell.ts`).
 */
function withoutRun(sqlite: DatabaseSync, agentId: string, messageId: string): RunPlace {
  const row = sqlite
    .prepare(
      `SELECT EXISTS (SELECT 1 FROM json_each(parts) p WHERE json_extract(p.value, '$.kind') = 'workspace') AS brings
       FROM messages WHERE id = ? AND author_kind = 'agent' AND author_agent_id = ?`,
    )
    .get(messageId, agentId)
  if (row === undefined) return UNKNOWN
  const everCoded = isCodingId(sqlite, agentId) || codingFolderOf(sqlite, agentId) !== null
  return row['brings'] === 1 || !everCoded ? OWN : UNKNOWN
}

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
): { own: true } | { path: string } | null {
  if (name.startsWith('of:')) {
    const place = messagePlace(sqlite, agentId, name.slice(3))
    return 'own' in place || 'path' in place ? place : null
  }
  const known = sqlite
    .prepare(
      `SELECT DISTINCT work_copy AS path FROM message_runs WHERE agent_id = ?1 AND work_copy IS NOT NULL
       UNION SELECT root FROM work_copies WHERE ?2 UNION SELECT path FROM workspaces WHERE ?2`,
    )
    // One that isn't a coding agent now has only the folders of its old runs.
    .all(agentId, isCodingId(sqlite, agentId) ? 1 : 0)
  for (const { path } of known) {
    const real = realOf(String(path))
    if (folderKey(real) === name) return { path: real }
  }
  return null
}
