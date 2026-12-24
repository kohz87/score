import type { DatabaseSync } from 'node:sqlite'
import { CODING_RUNTIMES_SQL } from '../engines/engine-of.ts'

// Tool calls that never said how they ended. With its run over nobody is told any more, so none may stay "running".

type RunEnded = 'completed' | 'failed' | 'cancelled' | 'interrupted'

/** What people read of a tool that was running when its run ended. The web app knows them by "whether this finished". */
export const TOOL_CUT: Record<RunEnded, string> = {
  completed: 'Whether this finished is unknown',
  failed: 'The turn ended; whether this finished is unknown',
  cancelled: 'Stopped; whether this finished is unknown',
  interrupted: 'Score restarted; whether this finished is unknown',
}

/** `words` null: they count as done. */
export function endOpenTools(
  sqlite: DatabaseSync,
  runId: string,
  words: string | null,
  now: string,
): void {
  sqlite
    .prepare(
      "UPDATE tool_calls SET status = ?, ended_at = ?, result_preview = ? WHERE run_id = ? AND status = 'running'",
    )
    .run(words === null ? 'ok' : 'error', now, words, runId)
}

/** Of a coding program's run. One that ended its turn well leaves out how some steps ended: those are done, as the chat says. */
export const endProgramTools = (
  sqlite: DatabaseSync,
  runId: string,
  status: RunEnded,
  now: string,
): void => endOpenTools(sqlite, runId, status === 'completed' ? null : TOOL_CUT[status], now)

/** At a start: what runs left open that ended before Score did this, or that something else ended (`reset-history`). */
export function endLeftProgramTools(sqlite: DatabaseSync, now: string): void {
  const left = sqlite
    .prepare(
      `SELECT r.id, r.status, r.ended_at FROM runs r
       WHERE r.runtime IN ${CODING_RUNTIMES_SQL} AND r.status IN ('completed', 'failed', 'cancelled', 'interrupted')
         AND EXISTS (SELECT 1 FROM tool_calls t WHERE t.run_id = r.id AND t.status = 'running')`,
    )
    .all() as { id: string; status: RunEnded; ended_at: string | null }[]
  for (const { id, status, ended_at: endedAt } of left)
    endProgramTools(sqlite, id, status, endedAt ?? now)
}
