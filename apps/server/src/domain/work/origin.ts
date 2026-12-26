import { JobSourceSchema } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'

// Who began the work a turn belongs to (RT.CC-1). An opening message is written as the person's whoever started it, so the
// author alone says nothing: work is known by its opening message, and in a group chat also by its job's source.

/** `outside`: a trigger or an app. What can't be told apart counts as the stricter one. */
export type WorkOrigin = 'person' | 'schedule' | 'outside'

const BeganSchema = z.object({ began: z.enum(['schedule', 'outside']).nullable() })
const ofTask = (row: unknown): WorkOrigin =>
  row === undefined ? 'outside' : (BeganSchema.parse(row).began ?? 'person')

const RootSchema = z.object({ job_id: z.string().nullable(), person: z.int(), first: z.int() })

const FireSchema = z.object({ pressed: z.int() }).optional()
/** One time of a repeating job: the person's when they pressed "Run now" (RT.CC-2). One that isn't found is the schedule's. */
const ofFire = (row: unknown): WorkOrigin =>
  FireSchema.parse(row)?.pressed === 1 ? 'person' : 'schedule'

/** What the message opened, when Score wrote it itself. */
function opened(sqlite: DatabaseSync, messageId: string): WorkOrigin | null {
  if (sqlite.prepare('SELECT 1 FROM apps WHERE refresh_run_id = ?').get(messageId)) return 'outside'
  const fire = sqlite.prepare('SELECT pressed FROM score_fires WHERE message_id = ?').get(messageId)
  if (fire !== undefined) return ofFire(fire)
  // Also the opening of an earlier try: the job goes on, and Score wrote that message too.
  const task = sqlite
    .prepare(
      `SELECT began FROM score_tasks WHERE message_id = ?1
         OR id = (SELECT task_id FROM task_openings WHERE message_id = ?1)`,
    )
    .get(messageId)
  return task === undefined ? null : ofTask(task)
}

function ofJob(sqlite: DatabaseSync, jobId: string | null): WorkOrigin {
  const row = sqlite.prepare('SELECT source FROM jobs WHERE id = ?').get(jobId)
  const text = z.object({ source: z.string().nullable() }).optional().parse(row)?.source
  if (text == null) return 'person'
  let source: unknown
  try {
    source = JSON.parse(text)
  } catch {
    return 'outside'
  }
  const { data } = JobSourceSchema.safeParse(source)
  if (data?.kind === 'schedule')
    return ofFire(
      sqlite
        .prepare('SELECT pressed FROM score_fires WHERE job_id = ? AND repeating_id = ?')
        .get(jobId, data.triggerId),
    )
  return data?.kind === 'task'
    ? ofTask(sqlite.prepare('SELECT began FROM score_tasks WHERE id = ?').get(data.triggerId))
    : 'outside'
}

/**
 * Who began the work of a turn. `chainId` is the message its chain goes back to: what a person wrote there themselves makes
 * the work theirs, also in a job that something else started.
 */
export function workOrigin(
  sqlite: DatabaseSync,
  turn: { chainId: string; jobId: string | null },
): WorkOrigin {
  const made = opened(sqlite, turn.chainId)
  if (made !== null) return made
  const found = sqlite
    .prepare(
      `SELECT m.job_id, m.author_kind = 'you' AS person, NOT EXISTS (
         SELECT 1 FROM messages e WHERE e.job_id = m.job_id AND e.rowid < m.rowid) AS first
       FROM messages m WHERE m.id = ?`,
    )
    .get(turn.chainId)
  const root = RootSchema.optional().parse(found)
  // The first message of a job with a source is its opening, not the person's.
  if (root?.person === 1 && root.first === 0) return 'person'
  return ofJob(sqlite, root?.job_id ?? turn.jobId)
}

/** The same of the turn a run answers; a run without one is a person's own. */
export function originOfTurn(sqlite: DatabaseSync, turnId: string): WorkOrigin {
  const row = sqlite
    .prepare('SELECT chain_id AS chainId, job_id AS jobId FROM message_runs WHERE turn_id = ?')
    .get(turnId)
  const turn = z.object({ chainId: z.string(), jobId: z.string().nullable() }).optional().parse(row)
  return turn === undefined ? 'person' : workOrigin(sqlite, turn)
}
