import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import type { Opening } from './opening.ts'
import { SAYS } from './states.ts'

// What was said on a task since its work last began, for its next opening (RT.R5-5; answers and comments with RT.U5-6).

const COMMENTS = 20
const Lines = z.array(
  z.object({ n: z.int(), kind: z.string(), author: z.string(), text: z.string() }),
)

/**
 * The last try whose turn really started. One that was stopped, refused or late before that told its agent nothing, so what was
 * said before it is still to be told. A try's turn is stored in the same moment as its line.
 */
const begunAt = (sqlite: DatabaseSync, id: string): number =>
  z.object({ n: z.int() }).parse(
    sqlite
      .prepare(
        `SELECT coalesce(max(a.n), 0) AS n FROM score_task_activity a WHERE a.task_id = ?1 AND a.kind = 'begin'
           AND NOT EXISTS (SELECT 1 FROM message_runs m WHERE m.created_at = a.at AND m.run_id IS NULL
             AND m.chain_id = m.parent_message_id
             AND m.job_id IN (SELECT id FROM jobs WHERE json_extract(source, '$.triggerId') = ?1))`,
      )
      .get(id),
  ).n
const workedIn = (sqlite: DatabaseSync, jobId: string): boolean =>
  sqlite
    .prepare('SELECT 1 FROM message_runs WHERE job_id = ? AND run_id IS NOT NULL LIMIT 1')
    .get(jobId) !== undefined

/** `job`: the next try goes on in the context of this one, which has the older comments and results if anybody worked there. */
export function saidSince(
  sqlite: DatabaseSync,
  id: string,
  job: string | null,
): Pick<Opening, 'changes' | 'answers' | 'comments' | 'earlier'> {
  const goesOn = job !== null && workedIn(sqlite, job)
  const lines = Lines.parse(
    sqlite
      .prepare('SELECT n, kind, author, text FROM score_task_activity WHERE task_id = ? ORDER BY n')
      .all(id),
  )
  const begun = begunAt(sqlite, id)
  // All of it, whatever happened to the task in between: it may have been blocked, tried again or put back before it could begin.
  const since = lines.filter(({ n }) => n > begun)
  const changes = since.filter(
    ({ kind, author, text }) =>
      (kind === 'request_changes' || kind === 'restart') && author === 'you' && text !== SAYS[kind],
  )
  const answers = since.filter(({ kind, text }) => kind === 'answer' && text !== SAYS.answer)
  const asked = lines.findLast(
    ({ kind, n }) => ['fail', 'finish'].includes(kind) && n < (answers[0]?.n ?? 0),
  )
  const comments = lines
    .filter(({ kind, n }) => kind === 'comment' && (!goesOn || n > begun))
    .slice(-COMMENTS)
    .map(({ author: by, text }) => ({ by, text }))
  return {
    comments,
    earlier:
      goesOn || !begun ? null : (lines.findLast(({ kind }) => kind === 'finish')?.text ?? null),
    changes: changes.map(({ text }) => text).join('\n\n') || null,
    answers: answers.length
      ? {
          question: asked?.text ?? null,
          said: answers.map(({ author: by, text }) => ({ by, text })),
        }
      : null,
  }
}
