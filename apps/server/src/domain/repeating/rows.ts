import type { DatabaseSync } from 'node:sqlite'
import { PinnedModelSchema, RepeatingFireSchema, type RepeatingFire } from '@score/contract'
import { z } from 'zod'
import { eachRow, rowsOf, type Troubles } from '../../db/row-by-row.ts'
import { nextTime, timesOf, type Timed } from './due.ts'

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
  /** When its clean end was stored; the other outcomes say themselves that it is over. */
  settled_at: z.string().nullable(),
})
/** Runs whose end isn't stored yet, whether they have ended or not. */
const OPEN = "settled_at IS NULL AND outcome IN ('started', 'waiting')"
export type FireRow = z.infer<typeof FireSchema>

export function readFire(sqlite: DatabaseSync, id: string, dueAt: string): FireRow | null {
  const row = sqlite
    .prepare('SELECT * FROM score_fires WHERE repeating_id = ? AND due_at = ?')
    .get(id, dueAt)
  return row === undefined ? null : FireSchema.parse(row)
}

/** What lies further ahead was written while the computer's clock was wrong, and counts for nothing. */
const believable = (now: string) => new Date(Date.parse(now) + 86_400_000).toISOString()

/** Stored as missed by a clock that was ahead, though the time is still to come. */
const NOT_YET = "outcome = 'missed' AND due_at > ?1 AND noted_at > ?2"

/** The newest time the job has a row for. */
export function lastDue(sqlite: DatabaseSync, id: string, now: string): string | null {
  const row = sqlite
    .prepare(
      `SELECT max(due_at) AS at FROM score_fires WHERE repeating_id = ?3 AND due_at <= ?2 AND NOT (${NOT_YET})`,
    )
    .get(now, believable(now), id) as { at: string | null }
  return row.at
}

/** Takes the time for one run: the key holds one row for it. False when somebody has it already. */
export function claimFire(
  sqlite: DatabaseSync,
  id: string,
  dueAt: string,
  byHand: boolean,
  now: string,
  pressed = false,
): boolean {
  const { changes } = sqlite
    .prepare(
      `INSERT INTO score_fires (repeating_id, due_at, outcome, by_hand, noted_at, pressed) VALUES (?, ?, 'waiting', ?, ?, ?)
       ON CONFLICT DO NOTHING`,
    )
    .run(id, dueAt, Number(byHand), now, Number(pressed))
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

/** Its work began. */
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

/** A clean end changes only this, so that a chat's job somebody reopens later isn't closed again. */
export function noteCleanEnd(
  sqlite: DatabaseSync,
  fire: { id: string; dueAt: string },
  now: string,
): void {
  sqlite
    .prepare('UPDATE score_fires SET settled_at = ? WHERE repeating_id = ? AND due_at = ?')
    .run(now, fire.id, fire.dueAt)
}

/** The unsettled runs of a job, or without an id of all, removed jobs too. */
export const openFires = (sqlite: DatabaseSync, id?: string, troubles?: Troubles): FireRow[] =>
  eachRow(
    id === undefined
      ? rowsOf(sqlite.prepare(`SELECT * FROM score_fires WHERE ${OPEN}`))
      : rowsOf(sqlite.prepare(`SELECT * FROM score_fires WHERE ${OPEN} AND repeating_id = ?`), id),
    (row) => `The run of repeating job ${String(row['repeating_id'])} at ${String(row['due_at'])}`,
    (row) => [FireSchema.parse(row)],
    troubles,
  )

/** Moves the schedule to the first time after both `dueAt` and now, or turns the job off when there is none. */
export function moveOn(sqlite: DatabaseSync, row: RepeatingRow, dueAt: string, now: string): void {
  const next = nextTime(row, new Date(Math.max(Date.parse(now), Date.parse(dueAt))))
  if (next === null) return turnOff(sqlite, row.id, ONE_TIME, now)
  sqlite
    .prepare('UPDATE score_repeating SET next_run_at = ?, updated_at = ? WHERE id = ?')
    .run(next.toISOString(), now, row.id)
}

interface Correction {
  id: string
  next: string
  anchor: string
}

/**
 * The jobs whose next time was set by a clock that was ahead, and lies later than their schedule says: without a correction
 * they would be silent until then. Times that were stored as missed don't come again after a small step back.
 */
export function jobsAhead(sqlite: DatabaseSync, now: string, troubles?: Troubles): Correction[] {
  const latest = believable(now)
  const missedUntil = sqlite.prepare(
    `SELECT max(noted_at) AS at FROM score_fires WHERE repeating_id = ? AND outcome = 'missed' AND noted_at <= ?`,
  )
  const rows = rowsOf(
    sqlite.prepare('SELECT * FROM score_repeating WHERE enabled = 1 AND updated_at > ?'),
    now,
  )
  return eachRow(
    rows,
    ({ id }) => timesOf(String(id)),
    (found) => {
      const row = RowSchema.parse(found)
      const anchor = row.anchor_at > latest ? now : row.anchor_at
      const missed = missedUntil.get(row.id, latest)?.['at'] as string | null
      const last = lastDue(sqlite, row.id, now)
      const after = [now, anchor, last ?? now, missed ?? now].sort().at(-1)!
      const next = nextTime({ ...row, anchor_at: anchor }, new Date(after))?.toISOString()
      return next !== undefined && next < row.next_run_at! ? [{ id: row.id, next, anchor }] : []
    },
    troubles,
  )
}

/** Times that haven't come weren't missed. The other rows that lie ahead get the present one, in their order: new ones must not sort below them. */
export function correctJob(
  sqlite: DatabaseSync,
  { id, next, anchor }: Correction,
  now: string,
): void {
  sqlite
    .prepare(`DELETE FROM score_fires WHERE repeating_id = ?3 AND ${NOT_YET}`)
    .run(now, believable(now), id)
  const ahead = sqlite
    .prepare(
      `SELECT due_at FROM score_fires WHERE repeating_id = ? AND due_at > ? AND outcome != 'waiting' ORDER BY due_at DESC`,
    )
    .all(id, believable(now))
  const move = sqlite.prepare(
    'UPDATE OR IGNORE score_fires SET due_at = ? WHERE repeating_id = ? AND due_at = ?',
  )
  for (const [i, { due_at }] of ahead.entries())
    move.run(new Date(Date.parse(now) - i).toISOString(), id, due_at!)
  sqlite
    .prepare(
      'UPDATE score_repeating SET next_run_at = ?, anchor_at = ?, updated_at = ? WHERE id = ?',
    )
    .run(next, anchor, now, id)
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
/** `reason` of a run that a restart of Score cut off: shown, and no failure of the agent or the job either. */
export const RESTARTED = 'Score restarted while this was running.'
const NOT_COUNTED: readonly string[] = [STOPPED, RESTARTED]
const MOST_FAILURES = 3

/** Stores a failure; the third in a row since the job was turned on turns it off. */
export function noteFailure(
  sqlite: DatabaseSync,
  fire: { id: string; dueAt: string },
  reason: string,
  now: string,
): void {
  noteFire(sqlite, fire, { outcome: 'failed', reason }, now)
  if (NOT_COUNTED.includes(reason)) return
  const last = sqlite
    .prepare(
      `SELECT f.outcome FROM score_fires f JOIN score_repeating r ON r.id = f.repeating_id
       WHERE r.id = ? AND f.due_at > r.anchor_at AND f.outcome IN ('started', 'failed')
         AND coalesce(f.reason, '') NOT IN (SELECT value FROM json_each(?))
       ORDER BY f.due_at DESC LIMIT ?`,
    )
    .all(fire.id, JSON.stringify(NOT_COUNTED), MOST_FAILURES) as { outcome: string }[]
  if (last.length === MOST_FAILURES && last.every((row) => row.outcome === 'failed'))
    turnOff(sqlite, fire.id, `It failed three times in a row. The last time: ${reason}`, now)
}
