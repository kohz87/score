import type { DatabaseSync } from 'node:sqlite'
import { runPlace } from '../domain/run-place.ts'
import { folderKey } from '../workspace/agent-workspace.ts'

/**
 * The folder a run works in: the ref of its agent, or the key of the project or copy it worked in. Only a coding agent works in
 * such a one. A run that is over keeps it when the agent leaves the project; the ref of a project that is gone leads nowhere,
 * and not to other files of the same name.
 */
export function folderOfRun(sqlite: DatabaseSync, agentId: string, runId: string | null): string {
  const place = runPlace(sqlite, agentId, runId)
  if ('unknown' in place) {
    // The note of a file that it changed was made while it worked there.
    const row = sqlite.prepare('SELECT folder FROM run_files WHERE run_id = ? LIMIT 1').get(runId)
    return row === undefined ? 'unknown' : String(row['folder'])
  }
  return 'path' in place ? folderKey(place.path) : `agent:${agentId}`
}
