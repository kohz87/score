import type { DatabaseSync } from 'node:sqlite'
import { roomWorkspacePathFor } from '../domain/workspaces.ts'
import { isCodingId } from '../engines/engine-of.ts'
import { folderKey } from '../workspace/agent-workspace.ts'

/**
 * The folder a run works in: the ref of its agent, or the key of the project of its chat. Only a coding agent works in that one,
 * and its real path is stored.
 */
export function folderOfRun(sqlite: DatabaseSync, agentId: string, runId: string | null): string {
  const own = `agent:${agentId}`
  if (runId === null || !isCodingId(sqlite, agentId)) return own
  const row = sqlite.prepare('SELECT room_id FROM message_runs WHERE run_id = ?').get(runId)
  const project = row && roomWorkspacePathFor(sqlite, String(row['room_id']), agentId)
  return project ? folderKey(project) : own
}
