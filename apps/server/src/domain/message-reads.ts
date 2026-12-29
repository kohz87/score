import type { DatabaseSync } from 'node:sqlite'

// Reads of a conversation that every turn makes. Agents may talk without a limit (decision 197), so each of these reads
// a bounded number of rows through an index, however long the conversation is (invariant NT-4).

/** A message with a summary part; exactly the words of the index `messages_summaries` (0118). */
export const HAS_SUMMARY = `instr(parts, '"kind":"summary"') > 0`

/** A line of Score about a goal: it has only ids, so in a list for an agent it would be a reply without words. */
export const HAS_GOAL_NOTE = `instr(parts, '"kind":"goal_note"') > 0`
/** The same, or the card: an agent is told of a goal once it has ended (`goals/told-in-chat.ts`). */
export const HAS_GOAL = `(${HAS_GOAL_NOTE} OR instr(parts, '"kind":"goal"') > 0)`

/** Unread is counted no further than this. */
export const UNREAD_MAX = 1000

/** Agent messages of a job the person hasn't read, at most `UNREAD_MAX`. */
export function unreadOf(sqlite: DatabaseSync, jobId: string): number {
  const read = sqlite
    .prepare(
      'SELECT last_read_message_created_at AS at, last_read_message_id AS id FROM job_reads WHERE job_id = ?',
    )
    .get(jobId) as { at: string; id: string } | undefined
  return (
    sqlite
      .prepare(
        `SELECT count(*) AS n FROM (
           SELECT 1 FROM messages INDEXED BY messages_job_author
           WHERE job_id = ? AND author_kind = 'agent' AND deleted_at IS NULL AND (created_at, id) > (?, ?) LIMIT ?)`,
      )
      .get(jobId, read?.at ?? '', read?.id ?? '', UNREAD_MAX) as { n: number }
  ).n
}

/** When the job's newest visible message was written, or null. */
export function lastMessageAt(sqlite: DatabaseSync, jobId: string): string | null {
  const newest = (author: 'you' | 'agent') =>
    (
      sqlite
        .prepare(
          `SELECT created_at AS at FROM messages INDEXED BY messages_job_author
           WHERE job_id = ? AND author_kind = ? AND deleted_at IS NULL ORDER BY created_at DESC, id DESC LIMIT 1`,
        )
        .get(jobId, author) as { at: string } | undefined
    )?.at ?? null
  const [you, agent] = [newest('you'), newest('agent')]
  return you === null || (agent !== null && agent > you) ? agent : you
}
