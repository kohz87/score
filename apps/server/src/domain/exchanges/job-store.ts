import { randomBytes } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { Job, JobCreateRequest } from '@score/contract'
import type { DomainEventDraft } from '../../hub/ingest.ts'
import { HttpError } from '../../errors.ts'
import { HOLDS_LINE_SQL } from '../work/holds-line.ts'
import { jobEvent } from './job-view.ts'

/**
 * 3.28.0 (decision 164): a group chat's one active job — not its own thread, not deleted, not finished, and not an app's call
 * that broke off (RT.U3-18). Rooms that held
 * several before keep them (the oldest is answered); a direct chat's one-to-ones are not limited.
 */
export function activeJob(
  sqlite: DatabaseSync,
  roomId: string,
  except?: string,
): { id: string; title: string } | null {
  const room = sqlite.prepare('SELECT role FROM rooms WHERE id = ?').get(roomId) as
    { role: string } | undefined
  if (!room || room.role === 'direct') return null
  const row = sqlite
    .prepare(
      `SELECT j.id, j.title FROM jobs j WHERE j.room_id = ? AND j.id != ? AND ${HOLDS_LINE_SQL}
       ORDER BY j.created_at, j.id LIMIT 1`,
    )
    .get(roomId, except ?? '') as { id: string; title: string } | undefined
  return row ?? null
}

/** Refuses a second active job in a group chat: the person ends the running one first (`POST /api/jobs/:id/end`). */
export function assertNoActiveJob(sqlite: DatabaseSync, roomId: string, except?: string): void {
  const running = activeJob(sqlite, roomId, except)
  if (running)
    throw new HttpError(
      409,
      'job_running',
      `This chat already has a job running: “${running.title}”. Stop it first, or start this in another chat.`,
      { jobId: running.id, title: running.title },
    )
}

/** A new job (thread) in a room; its agents get sessions of their own (`score-<room>-<job>-<agent>`). */
export function createJob(
  sqlite: DatabaseSync,
  roomId: string,
  title: string,
  now: string,
  options: Omit<JobCreateRequest, 'title'> = {},
  /** The fake team's seed lays out a room that predates the one-job rule (several open topics). */
  rule: { allowBusy?: boolean } = {},
): { job: Job; drafts: DomainEventDraft[] } {
  const room = sqlite.prepare('SELECT routing, role FROM rooms WHERE id = ?').get(roomId) as
    { routing: string; role: string } | undefined
  if (!room) throw new HttpError(404, 'not_found', 'Couldn’t find that room.')
  // A room on @mentions (an orchestration or workflow run's since 11.11) is one thread its executor routes. A direct
  // room may hold one-to-ones (11.2): the classic shell shows only its default job, and it has one agent.
  if (room.routing !== 'exchanges' && room.role !== 'direct')
    throw new HttpError(409, 'conflict', 'Only rooms that route with exchanges hold several jobs.')
  if (!rule.allowBusy) assertNoActiveJob(sqlite, roomId)
  const total = options.subagents?.maxTotal ?? null
  const id = `job_${randomBytes(12).toString('hex')}`
  sqlite
    .prepare(
      `INSERT INTO jobs (id, room_id, title, session_scheme, exchange_turns_max, turns_max, spend_cap_usd,
                         recipe_kind, recipe_ref, subagents_enabled, subagents_max_concurrent, subagents_max_total,
                         subagents_total_chosen, created_at, updated_at)
       VALUES (?, ?, ?, 'job', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      id,
      roomId,
      title,
      options.exchangeBudget ?? null,
      options.jobTurnLimit ?? null,
      options.spendCapUsd ?? null,
      options.recipe?.kind ?? null,
      options.recipe?.ref ?? null,
      options.subagents?.enabled === false ? 0 : 1,
      options.subagents?.maxConcurrent ?? null,
      // The column can't hold NULL; without a choice nothing reads its number.
      total ?? 20,
      Number(total !== null),
      now,
      now,
    )
  const drafts = jobEvent(sqlite, id)
  return { job: (drafts[0] as { data: Job }).data, drafts }
}

/**
 * The hidden place of turns that nobody watches (RT.U5-1), in a Direct chat only and once. It is a deleted chat from its first
 * moment, so no list and no page has it.
 */
export function hiddenJob(
  sqlite: DatabaseSync,
  { id, roomId, title }: { id: string; roomId: string; title: string },
  now: string,
): void {
  sqlite
    .prepare(
      `INSERT INTO jobs (id, room_id, title, state, session_scheme, is_default, created_at, updated_at, closed_at, deleted_at)
       SELECT ?1, id, ?2, 'closed', 'job', 0, ?3, ?3, ?3, ?3 FROM rooms WHERE id = ?4 AND role = 'direct'
       ON CONFLICT (id) DO NOTHING`,
    )
    .run(id, title, now, roomId)
}

/** The newest visible message of a job: what a turn Score starts on the person's behalf is attached to. */
export function latestMessage(sqlite: DatabaseSync, jobId: string): string {
  const row = sqlite
    .prepare(
      'SELECT id FROM messages WHERE job_id = ? AND deleted_at IS NULL ORDER BY created_at DESC, id DESC LIMIT 1',
    )
    .get(jobId) as { id: string } | undefined
  if (!row) throw new HttpError(409, 'conflict', 'This job has no messages to continue from.')
  return row.id
}
