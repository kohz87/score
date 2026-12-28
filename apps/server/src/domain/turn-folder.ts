import type { DatabaseSync } from 'node:sqlite'
import { codingFolderOf } from '../engines/engine-of.ts'
import { goalFolder } from './goals/work/store.ts'
import { projectFolder, roomWorkspacePathFor } from './workspaces.ts'

// In which folder an agent's turn works (RT.U4-13). A message written in Code says so itself, for the person had that folder
// before them; any other goes by its chat. Every place that asks, before, during and after a turn, asks here. Only coding
// agents ever work in another folder than their own.

/** `CodeAboutPart.worksIn` of the person's message, or null. */
function saidFolder(sqlite: DatabaseSync, messageId: string): string | null {
  const row = sqlite
    .prepare(
      `SELECT json_extract(p.value, '$.worksIn') AS ref FROM messages m, json_each(m.parts) p
       WHERE m.id = ? AND m.author_kind = 'you' AND json_extract(p.value, '$.kind') = 'code' LIMIT 1`,
    )
    .get(messageId) as { ref: string | null } | undefined
  return row?.ref ?? null
}

const PROJECT = 'project:'

/**
 * The copy that this chat's long work goes on in (decision 239), while the folder the chat would work in without it is still
 * the one it was made from: `path`, or the agent's own.
 */
function copyFolder(
  sqlite: DatabaseSync,
  { agentId, messageId }: TurnPlace,
  path: string | null,
): string | null {
  const row = sqlite
    .prepare(
      `SELECT c.root FROM work_copies c JOIN messages m ON m.job_id = c.job_id
       WHERE m.id = ? AND c.agent_id = ? AND c.state = 'ready'
         AND c.set_aside_at IS NULL AND c.chosen = ?`,
    )
    .get(messageId, agentId, path ?? codingFolderOf(sqlite, agentId)) as
    { root: string } | undefined
  return row?.root ?? null
}

export interface TurnPlace {
  agentId: string
  roomId: string
  /** The message the turn answers. */
  messageId: string
}

/**
 * `path` null: the agent's own folder. `left`: the message is about a project that the agent isn't in any more, or that is
 * gone; `path` is then where it lies, if anywhere, for a turn that has been there. `inCopy` false: without looking for a copy.
 */
export function turnFolder(
  sqlite: DatabaseSync,
  place: TurnPlace,
  inCopy = true,
): { path: string | null } | { left: string; path: string | null } {
  const { agentId, roomId, messageId } = place
  const said = saidFolder(sqlite, messageId)
  if (said === null) {
    const path = roomWorkspacePathFor(sqlite, roomId, agentId)
    // The goal's one copy, for every agent that works on it (decision 241).
    const ofGoal = inCopy ? goalFolder(sqlite, messageId) : null
    if (ofGoal !== null) return { path: ofGoal }
    return { path: (inCopy ? copyFolder(sqlite, place, path) : null) ?? path }
  }
  if (!said.startsWith(PROJECT)) return { path: null }
  const id = said.slice(PROJECT.length)
  const path = projectFolder(sqlite, id)?.path ?? null
  const isIn =
    path !== null &&
    sqlite
      .prepare('SELECT 1 FROM workspace_agents WHERE workspace_id = ? AND agent_id = ?')
      .get(id, agentId) !== undefined
  return isIn ? { path } : { left: said, path }
}
