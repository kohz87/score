import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { HttpError } from '../../errors.ts'
import type { DomainEventDraft } from '../../hub/ingest.ts'
import { endGrants } from '../../runtimes/score/grants.ts'
import { assertNoGoalAtWork } from '../goals/at-work.ts'
import { markStaleSummaries } from '../summary-stale.ts'
import { readRoom, roomChanged, roomRow } from '../rooms.ts'
import { assertNoActiveJob, jobEvent, jobRow, OPEN_EXCHANGE, type JobRow } from './store.ts'

// A job's own lifecycle from the job menu (decision 121, D6): rename, close and reopen, delete and undo.

const LifeSchema = z.object({ deleted_at: z.string().nullable(), closed_at: z.string().nullable() })

function life(sqlite: DatabaseSync, jobId: string): z.infer<typeof LifeSchema> {
  return LifeSchema.parse(
    sqlite.prepare('SELECT deleted_at, closed_at FROM jobs WHERE id = ?').get(jobId),
  )
}

/** The job, refusing the default job: it is the room's own thread, named after the room and never closed or deleted. */
function namedJob(sqlite: DatabaseSync, jobId: string): JobRow {
  const job = jobRow(sqlite, jobId)
  if (!job || life(sqlite, jobId).deleted_at)
    throw new HttpError(404, 'not_found', 'Couldn’t find that job.')
  if (job.is_default)
    throw new HttpError(
      409,
      'conflict',
      'The room’s own thread follows the room: rename or delete the room instead.',
    )
  return job
}

/**
 * Work still running or queued in the job, or an exchange not finished (a paused one holds its turn with no run row):
 * closing or deleting waits for it — the person stops the job first, which stops its exchanges.
 */
function busy(sqlite: DatabaseSync, jobId: string): boolean {
  return Boolean(
    sqlite
      .prepare(
        `SELECT 1 FROM message_runs WHERE job_id = ? AND purpose IS NULL AND state IN ('pending', 'active')
         UNION ALL SELECT 1 FROM exchanges WHERE job_id = ? AND ${OPEN_EXCHANGE} LIMIT 1`,
      )
      .get(jobId, jobId),
  )
}

function refuseWhileBusy(sqlite: DatabaseSync, jobId: string, what: string): void {
  assertNoGoalAtWork(sqlite, jobId)
  if (busy(sqlite, jobId))
    throw new HttpError(
      409,
      'conflict',
      `The job is still working. Stop it first, then ${what} it.`,
    )
}

function touch(sqlite: DatabaseSync, jobId: string, sets: string, values: unknown[], now: string) {
  sqlite
    .prepare(`UPDATE jobs SET ${sets}, updated_at = ?, version = version + 1 WHERE id = ?`)
    .run(...(values as never[]), now, jobId)
}

/** The job ends or comes back: what was allowed "for this session" in it ends too (RT-runtime.md 7.2). */
function turn(sqlite: DatabaseSync, jobId: string, sets: string, values: unknown[], now: string) {
  touch(sqlite, jobId, sets, values, now)
  endGrants(sqlite, { jobId }, now)
}

export function renameJob(
  sqlite: DatabaseSync,
  jobId: string,
  title: string,
  now: string,
): DomainEventDraft[] {
  const job = namedJob(sqlite, jobId)
  if (job.title === title) return []
  touch(sqlite, jobId, 'title = ?', [title], now)
  return jobEvent(sqlite, jobId)
}

export function closeJob(sqlite: DatabaseSync, jobId: string, now: string): DomainEventDraft[] {
  const job = namedJob(sqlite, jobId)
  if (job.state === 'closed') return []
  refuseWhileBusy(sqlite, jobId, 'close')
  turn(sqlite, jobId, "state = 'closed', closed_at = ?", [now], now)
  return jobEvent(sqlite, jobId)
}

/**
 * Closes a job though work may still be settling in it — a closed job stays closed whatever settles (3.28.0: Stop job
 * after its Stop, and a run's job when the run is over). The default thread is refused.
 */
export function closeJobNow(sqlite: DatabaseSync, jobId: string, now: string): DomainEventDraft[] {
  const job = namedJob(sqlite, jobId)
  if (job.state === 'closed') return []
  turn(sqlite, jobId, "state = 'closed', closed_at = ?", [now], now)
  return jobEvent(sqlite, jobId)
}

/** A run's job closes when its run ends (3.28.0): the run was the job. Nothing is refused here; the run is over. */
export function closeRunJobs(sqlite: DatabaseSync, runId: string, now: string): DomainEventDraft[] {
  const jobs = sqlite
    .prepare(
      "SELECT id FROM jobs WHERE recipe_ref = ? AND is_default = 0 AND deleted_at IS NULL AND state != 'closed'",
    )
    .all(runId) as { id: string }[]
  return jobs.flatMap(({ id }) => {
    turn(sqlite, id, "state = 'closed', closed_at = ?", [now], now)
    return jobEvent(sqlite, id)
  })
}

export function reopenJob(sqlite: DatabaseSync, jobId: string, now: string): DomainEventDraft[] {
  const job = namedJob(sqlite, jobId)
  if (job.state !== 'closed') return []
  // One job per group chat (3.28.0): a closed job comes back only while no other is running.
  assertNoActiveJob(sqlite, job.room_id, jobId)
  turn(sqlite, jobId, "state = 'open', closed_at = NULL", [], now)
  return jobEvent(sqlite, jobId)
}

/**
 * Soft delete. The job's messages are soft-deleted with the job's own timestamp, so every reader that already leaves
 * deleted messages out (room reads, unread counts, search, exports, agents' context) leaves them out too, and undo
 * restores exactly those (messages deleted one by one before stay deleted).
 */
export function deleteJob(sqlite: DatabaseSync, jobId: string, now: string): DomainEventDraft[] {
  const job = jobRow(sqlite, jobId)
  if (!job) throw new HttpError(404, 'not_found', 'Couldn’t find that job.')
  if (life(sqlite, jobId).deleted_at) return []
  namedJob(sqlite, jobId)
  refuseWhileBusy(sqlite, jobId, 'delete')
  const before = readRoom(sqlite, job.room_id, roomRow(sqlite, job.room_id).updated_at)
  turn(sqlite, jobId, 'deleted_at = ?', [now], now)
  sqlite
    .prepare('UPDATE messages SET deleted_at = ? WHERE job_id = ? AND deleted_at IS NULL')
    .run(now, jobId)
  // As a message delete does: summaries that quoted the job's messages go stale, the room's list entry is redone.
  // Attachments are kept (undo can bring the messages back); a room delete releases them.
  return [
    { type: 'job.deleted', data: { id: jobId, roomId: job.room_id } },
    ...markStaleSummaries(sqlite, job.room_id, now),
    ...roomChanged(sqlite, job.room_id, now, before),
  ]
}

export function restoreJob(sqlite: DatabaseSync, jobId: string, now: string): DomainEventDraft[] {
  const job = jobRow(sqlite, jobId)
  if (!job) throw new HttpError(404, 'not_found', 'Couldn’t find that job.')
  const { deleted_at: deletedAt } = life(sqlite, jobId)
  if (!deletedAt) return jobEvent(sqlite, jobId)
  if (!['done', 'closed'].includes(job.state) && !job.is_default)
    assertNoActiveJob(sqlite, job.room_id, jobId)
  const before = readRoom(sqlite, job.room_id, roomRow(sqlite, job.room_id).updated_at)
  sqlite
    .prepare('UPDATE messages SET deleted_at = NULL WHERE job_id = ? AND deleted_at = ?')
    .run(jobId, deletedAt)
  turn(sqlite, jobId, 'deleted_at = NULL', [], now)
  return [...jobEvent(sqlite, jobId), ...roomChanged(sqlite, job.room_id, now, before)]
}

/** Whether the job is deleted (reads of its results, workbench and exchanges answer 404 then). */
export function jobDeleted(sqlite: DatabaseSync, jobId: string): boolean {
  const row = sqlite.prepare('SELECT deleted_at FROM jobs WHERE id = ?').get(jobId) as
    { deleted_at: string | null } | undefined
  return Boolean(row?.deleted_at)
}

/** A person's message into a closed or deleted job is refused; the job menu reopens or undoes first. */
export function assertJobOpen(sqlite: DatabaseSync, jobId: string): void {
  const job = jobRow(sqlite, jobId)
  if (!job) return
  if (life(sqlite, jobId).deleted_at)
    throw new HttpError(404, 'not_found', 'Couldn’t find that job.')
  if (job.state === 'closed')
    throw new HttpError(409, 'conflict', 'That job is closed. Reopen it to write in it.')
}
