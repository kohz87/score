import type { DatabaseSync } from 'node:sqlite'
import type { DomainEventDraft } from '../../hub/ingest.ts'
import { closeWork } from '../work/close-work.ts'
import { needTask } from './rows.ts'
import { askLate, lateBefore } from './start.ts'
import { stopTask } from './stop.ts'
import { forgetWaiting } from './waiting.ts'
import { writing } from './writing.ts'

// The one rule for a time that was missed (decision 229): 12 hours after nothing else held it back the task no longer starts by
// itself, whatever kept it: Score was off, everyone, the team or the agent was paused, no place was free, a limit was reached.
// Its first turn may stand in the queue by then (`routing-queue.ts` lets it start nothing any more); that is taken back.

/** `?1`: the last moment that isn't late; `?2`: only this one. Without what still waits for a task or has begun. */
const LATE = `SELECT id FROM score_tasks t WHERE due_at < ?1 AND (?2 IS NULL OR id = ?2) AND CASE status
    WHEN 'running' THEN run_id IS NULL AND EXISTS (SELECT 1 FROM message_runs m WHERE m.chain_id = t.message_id
      AND m.parent_message_id = t.message_id AND m.state = 'pending')
    ELSE status IN ('ready', 'scheduled') AND NOT EXISTS (SELECT 1 FROM score_task_links l JOIN score_tasks p ON p.id = l.depends_on
      WHERE l.task_id = t.id AND iif(t.start_rule = 'ended', p.ended_at, p.completed_at) IS NULL) END
  ORDER BY due_at, n`

/** Ids only, so that a row nobody can read stops no other. */
export const lateTasks = (sqlite: DatabaseSync, now: string, id: string | null = null): string[] =>
  sqlite
    .prepare(LATE)
    .all(lateBefore(now), id)
    .map((row) => String(row['id']))

/** It goes to Needs you with the question, and nothing of it waits anywhere any more. */
export function takeLate(sqlite: DatabaseSync, id: string, now: string): DomainEventDraft[] {
  if (!lateTasks(sqlite, now, id).length) return []
  const row = needTask(sqlite, id)
  const running = row.status === 'running'
  const before = running ? stopTask(sqlite, id, now).drafts : forgetWaiting(sqlite, id, now)
  const { drafts } = writing(sqlite, now, id, (w) => askLate(w, row, row.due_at!))
  const closed = running && row.job_id !== null ? closeWork(sqlite, row.job_id, now) : []
  return [...before, ...drafts, ...closed]
}
