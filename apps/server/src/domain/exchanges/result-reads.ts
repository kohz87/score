import type { DatabaseSync } from 'node:sqlite'
import type { Message } from '@score/contract'
import { messageFromRow } from '../rooms.ts'

// What Results and the Workbench read of a job. An open panel asks again about every second and agents may talk without a
// limit (decision 197), so each read goes through an index and stops at a bound, however long the job is (invariant NT-8).

/** The newest turns whose frames and reviews are read. */
export const RESULT_TURNS = 1000
/** The newest messages with a file, a document or a workspace file that are read. */
export const RESULT_MESSAGES = 2000

/** Exactly the words of the index `messages_results` (0121). */
const HAS_RESULT = `(instr(parts, '"kind":"file"') > 0 OR instr(parts, '"kind":"document"') > 0 OR instr(parts, '"kind":"workspace"') > 0)`

const newestFirst = (a: { created_at: string }, b: { created_at: string }) =>
  a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : 0

/** The newest turns of these jobs, as JSON lists for `json_each`; `more`: there are older ones. */
export function resultTurns(
  sqlite: DatabaseSync,
  scope: string[],
): { turns: string; runs: string; more: boolean } {
  const read = sqlite.prepare(
    `SELECT turn_id, run_id, created_at FROM message_runs INDEXED BY message_runs_job_created
     WHERE job_id = ? ORDER BY created_at DESC LIMIT ?`,
  )
  const rows = scope
    .flatMap(
      (jobId) =>
        read.all(jobId, RESULT_TURNS + 1) as {
          turn_id: string
          run_id: string | null
          created_at: string
        }[],
    )
    .sort(newestFirst)
  const newest = rows.slice(0, RESULT_TURNS)
  return {
    turns: JSON.stringify(newest.map((row) => row.turn_id)),
    runs: JSON.stringify(newest.flatMap((row) => (row.run_id === null ? [] : [row.run_id]))),
    more: rows.length > RESULT_TURNS,
  }
}

/** Agent messages of these jobs that carry a result, oldest first. */
export function resultMessages(sqlite: DatabaseSync, scope: string[]): Message[] {
  const read = sqlite.prepare(
    `SELECT * FROM messages INDEXED BY messages_results
     WHERE job_id = ? AND author_kind = 'agent' AND deleted_at IS NULL AND ${HAS_RESULT}
     ORDER BY created_at DESC, id DESC LIMIT ?`,
  )
  return scope
    .flatMap((jobId) => read.all(jobId, RESULT_MESSAGES) as { created_at: string }[])
    .sort(newestFirst)
    .slice(0, RESULT_MESSAGES)
    .reverse()
    .map(messageFromRow)
}
