import type { DatabaseSync } from 'node:sqlite'
import { turnFolder } from '../domain/turn-folder.ts'
import { isCodingId } from '../engines/engine-of.ts'
import { folderKey } from '../workspace/agent-workspace.ts'

/**
 * The folder a run works in: the ref of its agent, or the key of the project that its message or its chat is about. Only a
 * coding agent works in that one, and its real path is stored. A run that is over keeps it when the agent leaves the project;
 * the ref of a project that is gone leads nowhere, and not to other files of the same name.
 */
export function folderOfRun(sqlite: DatabaseSync, agentId: string, runId: string | null): string {
  const own = `agent:${agentId}`
  if (runId === null || !isCodingId(sqlite, agentId)) return own
  const row = sqlite
    .prepare('SELECT room_id, parent_message_id, work_copy FROM message_runs WHERE run_id = ?')
    .get(runId)
  if (!row) return own
  // Told by the run itself: the chat can have got a copy since, or lost it.
  if (row['work_copy'] !== null) return folderKey(String(row['work_copy']))
  const place = {
    agentId,
    roomId: String(row['room_id']),
    messageId: String(row['parent_message_id']),
  }
  const folder = turnFolder(sqlite, place, false)
  if (folder.path !== null) return folderKey(folder.path)
  return 'left' in folder ? folder.left : own
}
