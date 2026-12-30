import type { DatabaseSync } from 'node:sqlite'
import { SharedWorkspaceSchema, type SharedWorkspace } from '@score/contract'
import { z } from 'zod'

// Shared workspaces (3.20.0): named folders agents are assigned to, many to many. Plain data here; the folder rules
// (`checkRoot`) are applied by the routes when a folder is added and by the coding runtime every time one is used.

const RowSchema = z.object({ id: z.string(), name: z.string(), path: z.string() })

/** Rooms the person still uses: not archived, nor the hidden one where a goal is worked on, whose guests have the folder only for that. */
const IN_USE = 'r.archived = 0 AND r.id NOT IN (SELECT room_id FROM goal_rooms)'

function assemble(sqlite: DatabaseSync, row: z.infer<typeof RowSchema>): SharedWorkspace {
  const agentIds = sqlite
    .prepare('SELECT agent_id FROM workspace_agents WHERE workspace_id = ? ORDER BY agent_id')
    .all(row.id)
    .map((r) => z.object({ agent_id: z.string() }).parse(r).agent_id)
  const roomIds = sqlite
    .prepare(
      `SELECT r.id FROM rooms r WHERE r.workspace_id = ? AND ${IN_USE} ORDER BY r.name, r.id`,
    )
    .all(row.id)
    .map((r) => z.object({ id: z.string() }).parse(r).id)
  return SharedWorkspaceSchema.parse({ ...row, agentIds, roomIds })
}

export function listSharedWorkspaces(sqlite: DatabaseSync): SharedWorkspace[] {
  return sqlite
    .prepare('SELECT id, name, path FROM workspaces ORDER BY name, id')
    .all()
    .map((row) => assemble(sqlite, RowSchema.parse(row)))
}

export function getSharedWorkspace(sqlite: DatabaseSync, id: string): SharedWorkspace | null {
  const row = sqlite.prepare('SELECT id, name, path FROM workspaces WHERE id = ?').get(id)
  return row === undefined ? null : assemble(sqlite, RowSchema.parse(row))
}

/** A project's name and folder as they are stored; the folder is checked by whoever opens it. */
export function projectFolder(
  sqlite: DatabaseSync,
  id: string,
): { name: string; path: string } | null {
  const row = sqlite.prepare('SELECT id, name, path FROM workspaces WHERE id = ?').get(id)
  return row === undefined ? null : RowSchema.parse(row)
}

/**
 * The folder a room has chosen for `agentId`, or null (the caller then uses the agent's own folder). In a room the choice counts
 * for every agent that works there (decision 265); in a one-to-one chat only for one that is assigned to the workspace. The path
 * is stored as it was when added; the caller must run it through `checkRoot` before using it.
 */
export function roomWorkspacePathFor(
  sqlite: DatabaseSync,
  roomId: string,
  agentId: string,
): string | null {
  const row = sqlite
    .prepare(
      `SELECT w.path FROM rooms r
         JOIN workspaces w ON w.id = r.workspace_id
         LEFT JOIN workspace_agents a ON a.workspace_id = w.id AND a.agent_id = ?
       WHERE r.id = ? AND (r.kind != 'direct' OR a.agent_id IS NOT NULL)`,
    )
    .get(agentId, roomId)
  return row === undefined ? null : z.object({ path: z.string() }).parse(row).path
}

/**
 * The project that a goal of this chat works on (decisions 241 and 257), or null: the own folder of whoever starts. A room's folder is
 * that of its goal whoever starts, also an agent from outside; in a one-to-one chat the agent has to be in the project. A chat where a
 * goal is worked on answers as the one that the goal is in, as it is now.
 */
export function goalProjectId(
  sqlite: DatabaseSync,
  { jobId, agentId }: { jobId: string; agentId: string },
): string | null {
  const row = sqlite
    .prepare(
      `SELECT CASE WHEN r.kind != 'direct' OR a.agent_id IS NOT NULL THEN r.workspace_id END AS id
       FROM jobs j LEFT JOIN goal_rooms g ON g.room_id = j.room_id
       LEFT JOIN jobs c ON c.id = g.chat_job_id
       JOIN rooms r ON r.id = coalesce(c.room_id, j.room_id)
       LEFT JOIN workspace_agents a ON a.workspace_id = r.workspace_id AND a.agent_id = ?
       WHERE j.id = ?`,
    )
    .get(agentId, jobId)
  return row?.['id'] == null ? null : String(row['id'])
}

/** The folders of the projects an agent is in, itself or as a member of a room in use that works there, as they were given. */
export const projectFoldersOf = (sqlite: DatabaseSync, agentId: string): string[] =>
  sqlite
    .prepare(
      `SELECT w.path FROM workspaces w
       WHERE EXISTS (SELECT 1 FROM workspace_agents a WHERE a.workspace_id = w.id AND a.agent_id = ?1)
          OR EXISTS (SELECT 1 FROM rooms r, json_each(r.members) m
                     WHERE r.workspace_id = w.id AND r.kind != 'direct' AND m.value = ?1 AND ${IN_USE})
       ORDER BY w.path`,
    )
    .all(agentId)
    .map((row) => String(row['path']))

/** Whether a folder is a project as it was given. */
export const isProject = (sqlite: DatabaseSync, path: string): boolean =>
  sqlite.prepare('SELECT 1 FROM workspaces WHERE path = ?').get(path) !== undefined

/** The folder a copy for long work was made from (decision 239); null: it is no such copy. */
export function copiedFrom(sqlite: DatabaseSync, root: string): string | null {
  const row = sqlite.prepare('SELECT chosen FROM work_copies WHERE root = ?').get(root)
  return row === undefined ? null : String(row['chosen'])
}
