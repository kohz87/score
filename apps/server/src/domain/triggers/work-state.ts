import type { DatabaseSync } from 'node:sqlite'
import type { TriggerWorkState } from '@score/contract'
import { z } from 'zod'
import { FROM_TRIGGER_SQL } from '../work/holds-line.ts'
import { readWait } from './waits.ts'

// How the work of one call is doing, for the app that sent it (RT.U3-16). Reads only, and says nothing about the content.

const JobSchema = z.object({ state: z.string(), asks: z.int(), runs: z.int() }).optional()

function jobWork(
  sqlite: DatabaseSync,
  triggerId: string,
  jobId: string,
): TriggerWorkState['state'] | null {
  const job = JobSchema.parse(
    sqlite
      .prepare(
        `SELECT j.state,
           EXISTS (SELECT 1 FROM agent_questions q WHERE q.job_id = j.id AND q.status = 'pending')
           OR EXISTS (SELECT 1 FROM exchanges e WHERE e.job_id = j.id AND e.pause_reason IS NOT NULL
                        AND e.state IN ('paused_budget', 'waiting_on_you'))
           OR EXISTS (SELECT 1 FROM message_runs m JOIN runs r ON r.id = m.run_id
                      WHERE m.job_id = j.id AND m.state = 'active' AND r.status = 'waiting_for_approval') AS asks,
           EXISTS (SELECT 1 FROM message_runs m WHERE m.job_id = j.id AND m.purpose IS NULL
                     AND m.state IN ('pending', 'active')) AS runs
         FROM jobs j WHERE j.id = ? AND j.deleted_at IS NULL AND ${FROM_TRIGGER_SQL}
           AND json_extract(j.source, '$.triggerId') = ?`,
      )
      .get(jobId, triggerId),
  )
  if (!job) return null
  if (job.state === 'done' || job.state === 'closed') return 'ended'
  return job.runs && !job.asks ? 'working' : 'waiting'
}

/**
 * `id`: the `jobId` or `queueId` a call was answered with. Null when this trigger never gave out such an id, or its job was
 * deleted: the caller can't tell the two apart, nor another trigger's work from either.
 */
export function workState(
  sqlite: DatabaseSync,
  triggerId: string,
  id: string,
): TriggerWorkState['state'] | null {
  const wait = readWait(sqlite, triggerId, id)
  if (wait === null) return jobWork(sqlite, triggerId, id)
  if (wait.waiting) return 'queued'
  return wait.jobId === null ? 'ended' : jobWork(sqlite, triggerId, wait.jobId)
}
