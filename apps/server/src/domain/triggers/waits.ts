import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'

// What became of a trigger's call that had to wait (RT.U3-16). Its caller got the id of its place in the queue and may ask for
// it at any time (`work-state.ts`); the queue itself forgets a call that started or was skipped.

interface Call {
  triggerId: string
  webhookId: string
}

export function noteWait(sqlite: DatabaseSync, queueId: string, call: Call): void {
  // At most one waits under a webhook id. One left open by a queue that was emptied some other way is over.
  endWait(sqlite, call, null)
  sqlite
    .prepare('INSERT INTO trigger_waits (queue_id, trigger_id, webhook_id) VALUES (?, ?, ?)')
    .run(queueId, call.triggerId, call.webhookId)
}

/** The call left the queue: as `jobId`, or as nothing. One that never waited has no row. */
export function endWait(
  sqlite: DatabaseSync,
  { triggerId, webhookId }: Call,
  jobId: string | null,
): void {
  sqlite
    .prepare(
      'UPDATE trigger_waits SET waiting = 0, job_id = ? WHERE trigger_id = ? AND webhook_id = ? AND waiting = 1',
    )
    .run(jobId, triggerId, webhookId)
}

const WaitSchema = z.object({
  waiting: z.int().transform((value) => value === 1),
  jobId: z.string().nullable(),
})
export type Wait = z.infer<typeof WaitSchema>

export function readWait(sqlite: DatabaseSync, triggerId: string, queueId: string): Wait | null {
  const row = sqlite
    .prepare(
      'SELECT waiting, job_id AS jobId FROM trigger_waits WHERE queue_id = ? AND trigger_id = ?',
    )
    .get(queueId, triggerId)
  return row === undefined ? null : WaitSchema.parse(row)
}
