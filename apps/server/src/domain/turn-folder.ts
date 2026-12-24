import type { DatabaseSync } from 'node:sqlite'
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

export interface TurnPlace {
  agentId: string
  roomId: string
  /** The message the turn answers. */
  messageId: string
}

/**
 * `path` null: the agent's own folder. `left`: the message is about a project that the agent isn't in any more, or that is
 * gone; `path` is then where it lies, if anywhere, for a turn that has been there.
 */
export function turnFolder(
  sqlite: DatabaseSync,
  { agentId, roomId, messageId }: TurnPlace,
): { path: string | null } | { left: string; path: string | null } {
  const said = saidFolder(sqlite, messageId)
  if (said === null) return { path: roomWorkspacePathFor(sqlite, roomId, agentId) }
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
