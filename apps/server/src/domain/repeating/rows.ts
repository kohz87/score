import type { DatabaseSync } from 'node:sqlite'
import { PinnedModelSchema, RepeatingFireSchema, type RepeatingFire } from '@score/contract'
import { z } from 'zod'
import { nextTime, type Timed } from './due.ts'

// The rows of Score's own repeating jobs and of the times they were due (RT.R5-3). This file and `store.ts` hold the only
// SQL that writes `score_repeating` and `score_fires`.

export const RowSchema = z.object({
  id: z.string(),
  agent_id: z.string(),
  title: z.string(),
  prompt: z.string(),
  schedule: z.string(),
  timezone: z.string(),
  room_id: z.string().nullable(),
  model: z
    .string()
    .nullable()
    .transform((value) =>
      value === null ? null : PinnedModelSchema.parse(JSON.parse(value) as unknown),
    ),
  spend_cap_usd: z.number().nullable(),
  enabled: z.literal([0, 1]).transform((value) => value === 1),
  paused_reason: z.string().nullable(),
  anchor_at: z.string(),
  next_run_at: z.string().nullable(),
  removed_at: z.string().nullable(),
})
export type RepeatingRow = z.infer<typeof RowSchema>

/** Removed ones too: what they started may still run. */
export function readRow(sqlite: DatabaseSync, id: string): RepeatingRow | null {
  const row = sqlite.prepare('SELECT * FROM score_repeating WHERE id = ?').get(id)
  return row === undefined ? null : RowSchema.parse(row)
}

/** What may be due, oldest first; `dueJobs` says how. */
export const dueRows = (sqlite: DatabaseSync, now: string): Timed[] =>
  sqlite
    .prepare(
      `SELECT id, schedule, timezone, anchor_at, next_run_at FROM score_repeating
       WHERE enabled = 1 AND next_run_at <= ? ORDER BY next_run_at, id`,
    )
    .all(now) as unknown as Timed[]

const FireSchema = z.object({
  repeating_id: z.string(),
  due_at: z.string(),
  outcome: RepeatingFireSchema.shape.outcome,
  reason: z.string().nullable(),
  job_id: z.string().nullable(),
  message_id: z.string().nullable(),
  by_hand: z.literal([0, 1]).transform((value) => value === 1),
  /** How it ended is stored, or its chat is gone: `noted_at` was last written when its opening message was. */
  settled: z.literal([0, 1]).transform((value) => value === 1),
})
const FIRES = `SELECT f.*, f.outcome NOT IN ('started', 'waiting') OR (f.outcome = 'started' AND NOT EXISTS (
    SELECT 1 FROM messages m WHERE m.id = f.message_id AND m.created_at = f.noted_at)) AS settled
  FROM score_fires f WHERE f.repeating_id = ?`
export type FireRow = z.infer<typeof FireSchema>

export function readFire(sqlite: DatabaseSync, id: string, dueAt: string): FireRow | null {
  const row = sqlite.prepare(`${FIRES} AND f.due_at = ?`).get(id, dueAt)
  return row === undefined ? null : FireSchema.parse(row)
}

/** The newest time the job has a row for. */
export function lastDue(sqlite: DatabaseSync, id: string): string | null {
  const row = sqlite
    .prepare('SELECT max(due_at) AS at FROM score_fires WHERE repeating_id = ?')
    .get(id) as { at: string | null }
  return row.at
}

/** Takes the time for one run: the key holds one row for it. False when somebody has it already. */
export function claimFire(
  sqlite: DatabaseSync,
  id: string,
  dueAt: string,
  byHand: boolean,
  now: string,
): boolean {
  const { changes } = sqlite
    .prepare(
      `INSERT INTO score_fires (repeating_id, due_at, outcome, by_hand, noted_at) VALUES (?, ?, 'waiting', ?, ?)
       ON CONFLICT DO NOTHING`,
    )
    .run(id, dueAt, Number(byHand), now)
  return changes === 1
}

export function noteFire(
  sqlite: DatabaseSync,
  fire: { id: string; dueAt: string },
  change: { outcome: RepeatingFire['outcome']; reason: string | null; missed?: number },
  now: string,
): void {
  sqlite
    .prepare(
      `UPDATE score_fires SET outcome = ?, reason = ?, missed = ?, noted_at = ?
       WHERE repeating_id = ? AND due_at = ?`,
    )
    .run(change.outcome, change.reason, change.missed ?? 0, now, fire.id, fire.dueAt)
}

/** Its work began. `now` is also the time of the opening message, which `settled` compares. */
export function noteStart(
  sqlite: DatabaseSync,
  fire: { id: string; dueAt: string },
  made: { jobId: string; messageId: string },
  now: string,
): void {
  sqlite
    .prepare(
      `UPDATE score_fires SET outcome = 'started', reason = NULL, job_id = ?, message_id = ?, noted_at = ?
       WHERE repeating_id = ? AND due_at = ?`,
    )
    .run(made.jobId, made.messageId, now, fire.id, fire.dueAt)
}

/** A clean end changes only when the row was noted, so that a chat's job somebody reopens later isn't closed again. */
export function noteCleanEnd(
  sqlite: DatabaseSync,
  fire: { id: string; dueAt: string },
  now: string,
): void {
  sqlite
    .prepare(
      `UPDATE score_fires SET noted_at = CASE noted_at WHEN ?1 THEN ?2 ELSE ?1 END
       WHERE repeating_id = ?3 AND due_at = ?4`,
    )
    .run(now, new Date(Date.parse(now) + 1).toISOString(), fire.id, fire.dueAt)
}

/**
 * The newest runs of a job that started or wait. It has one unfinished run at most, and rows of a later time only say why
 * it didn't run again. Three, not one: a run by hand can overtake a time that is due at that moment.
 */
export const recentFires = (sqlite: DatabaseSync, id: string): FireRow[] =>
  z
    .array(FireSchema)
    .parse(
      sqlite
        .prepare(`${FIRES} AND f.outcome IN ('started', 'waiting') ORDER BY f.due_at DESC LIMIT 3`)
        .all(id),
    )

/** Every run whose end isn't stored yet, whether it has ended or not; those of removed jobs too. */
export const unsettledFires = (sqlite: DatabaseSync): FireRow[] =>
  sqlite
    .prepare('SELECT id FROM score_repeating ORDER BY id')
    .all()
    .flatMap((row) => recentFires(sqlite, String(row['id'])).filter((fire) => !fire.settled))

/** Moves the schedule to the first time after both `dueAt` and now, or turns the job off when there is none. */
export function moveOn(sqlite: DatabaseSync, row: RepeatingRow, dueAt: string, now: string): void {
  const next = nextTime(row, new Date(Math.max(Date.parse(now), Date.parse(dueAt))))
  if (next === null) return turnOff(sqlite, row.id, ONE_TIME, now)
  sqlite
    .prepare('UPDATE score_repeating SET next_run_at = ?, updated_at = ? WHERE id = ?')
    .run(next.toISOString(), now, row.id)
}

/** `paused_reason` of a job that has had its last time. */
export const ONE_TIME = 'It was set for one time, and that time has come.'

/** Score turns it off itself and says why. One a person turned off keeps being theirs. */
export function turnOff(sqlite: DatabaseSync, id: string, reason: string, now: string): void {
  sqlite
    .prepare(
      `UPDATE score_repeating SET enabled = 0, next_run_at = NULL, paused_reason = ?, updated_at = ?
       WHERE id = ? AND enabled = 1`,
    )
    .run(reason, now, id)
}

/** `reason` of a run a person ended: that is no failure of the job. */
export const STOPPED = 'You stopped this.'
const MOST_FAILURES = 3

/** Stores a failure; the third in a row since the job was turned on turns it off. */
export function noteFailure(
  sqlite: DatabaseSync,
  fire: { id: string; dueAt: string },
  reason: string,
  now: string,
): void {
  noteFire(sqlite, fire, { outcome: 'failed', reason }, now)
  if (reason === STOPPED) return
  const last = sqlite
    .prepare(
      `SELECT f.outcome FROM score_fires f JOIN score_repeating r ON r.id = f.repeating_id
       WHERE r.id = ? AND f.due_at > r.anchor_at AND f.outcome IN ('started', 'failed') AND f.reason IS NOT ?
       ORDER BY f.due_at DESC LIMIT ?`,
    )
    .all(fire.id, STOPPED, MOST_FAILURES) as { outcome: string }[]
  if (last.length === MOST_FAILURES && last.every((row) => row.outcome === 'failed'))
    turnOff(sqlite, fire.id, `It failed three times in a row. The last time: ${reason}`, now)
}
