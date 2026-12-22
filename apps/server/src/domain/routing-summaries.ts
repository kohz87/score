import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { ScoreDb } from '../db/index.ts'
import type { Ingest } from '../hub/ingest.ts'
import { requestSummary, shouldAutoSummarise } from './room-summaries.ts'

/** The reply of a turn the person stopped: nothing may follow from it, a paid summary neither. */
const wasStopped = (sqlite: DatabaseSync, messageId: string): boolean =>
  sqlite
    .prepare(
      `SELECT 1 FROM message_runs t LEFT JOIN runs r ON r.id = t.run_id
       WHERE t.message_id = ? AND (t.stop_requested_at IS NOT NULL OR r.status = 'cancelled')`,
    )
    .get(messageId) !== undefined

/**
 * Opt-in summaries (PLAN 7.4a), one per job (11.1b): a job past its room's threshold gets a summary run through the
 * room's lead agent. Takes the ids of the messages that just completed.
 */
export async function summariseJobs(
  { db, ingest, closed }: { db: ScoreDb; ingest: Pick<Ingest, 'submit'>; closed: () => boolean },
  messageIds: Set<string>,
): Promise<void> {
  const jobs = new Map<string, { roomId: string; messageIds: string[] }>()
  db.read((sqlite) => {
    for (const messageId of messageIds) {
      const row = sqlite
        .prepare('SELECT room_id, job_id FROM messages WHERE id = ?')
        .get(messageId) as { room_id: string; job_id: string | null } | undefined
      if (!row?.job_id) continue
      const job = jobs.get(row.job_id) ?? { roomId: row.room_id, messageIds: [] }
      job.messageIds.push(messageId)
      jobs.set(row.job_id, job)
    }
  })
  for (const [jobId, { roomId, messageIds: completed }] of jobs) {
    const due = (sqlite: DatabaseSync) =>
      !completed.every((id) => wasStopped(sqlite, id)) && shouldAutoSummarise(sqlite, roomId, jobId)
    if (closed() || !db.read(due)) continue
    await ingest.submit({
      source: 'routing',
      identity: randomUUID(),
      apply: ({ sqlite, now }) => {
        // Re-checked inside the transaction; a refusal (paused, nothing to cover) just means "not now".
        if (due(sqlite)) requestSummary(sqlite, roomId, now, jobId)
        return []
      },
    })
  }
}
