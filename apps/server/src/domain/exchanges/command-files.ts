import type { DatabaseSync } from 'node:sqlite'
import type { Made } from './chat-files.ts'

// What commands of Score agents did to files, as `runtimes/score/made-files/` wrote it down (RT.U1-22).

/** The newest files that are read of one job. */
const FILES = 2000

/** The files of these runs (a JSON list), each as a full path; `cut`: there may be more than were written down or read. */
export function commandFiles(sqlite: DatabaseSync, runs: string): { made: Made[]; cut: boolean } {
  const rows = sqlite
    .prepare(
      `SELECT r.profile AS agent_id, l.at, l.folder || '/' || f.path AS path, f.what
       FROM json_each(?) ids CROSS JOIN command_looks l ON l.run_id = ids.value
         JOIN command_files f ON f.run_id = l.run_id AND f.seq = l.seq
         JOIN runs r ON r.id = l.run_id
       ORDER BY l.at DESC, l.run_id, l.seq DESC, f.path LIMIT ?`,
    )
    .all(runs, FILES + 1) as {
    agent_id: string
    at: string
    path: string
    what: 'made' | 'changed' | 'removed'
  }[]
  const more = sqlite
    .prepare(
      'SELECT 1 FROM command_looks WHERE more = 1 AND run_id IN (SELECT value FROM json_each(?)) LIMIT 1',
    )
    .get(runs)
  return {
    made: rows.slice(0, FILES).map(({ agent_id: agentId, at, path, what }) => ({
      ...{ source: 'written', agentId, at, path, command: what },
    })),
    cut: more !== undefined || rows.length > FILES,
  }
}
