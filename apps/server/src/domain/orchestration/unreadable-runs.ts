import type { DatabaseSync } from 'node:sqlite'
import { rowOf, rowsOf } from '../../db/row-by-row.ts'
import { HttpError } from '../../errors.ts'
import { touch, type Ctx } from './ctx.ts'
import { bumpAdmission } from './ops.ts'
import { addHistory, type OrchRow } from './store.ts'

// A run that can't be read (its definition, or any row of it): it is paused with the reason `unreadable` and keeps what it
// has. Everything here reads single columns, never a whole row, so that it works for such a run too.

/**
 * The columns that say where a run stands. The tables hold their types and their words, so they can always be read. The row
 * has the others as well, unread: `OrchRowSchema` says whether they can be.
 */
export type RunHead = Pick<
  OrchRow,
  | 'id'
  | 'planner'
  | 'status'
  | 'pause_reason'
  | 'manual_paused_at'
  | 'deadline_at'
  | 'stop_requested_at'
  | 'revision'
>
export const UNREADABLE = 'unreadable'
const HEAD = 'SELECT * FROM orchestrations'

export const runHead = (sqlite: DatabaseSync, id: string): RunHead | undefined =>
  rowOf(sqlite.prepare(`${HEAD} WHERE id = ?`), id) as RunHead | undefined

/** All runs of one kind, the newest first. */
export const runHeads = (sqlite: DatabaseSync, planner: RunHead['planner']): RunHead[] =>
  rowsOf(
    sqlite.prepare(`${HEAD} WHERE planner = ? ORDER BY created_at DESC, id`),
    planner,
  ) as unknown as RunHead[]

/** The run, and when `planner` is given only one of that kind; its own error for every other id. */
export function requireHead(
  sqlite: DatabaseSync,
  id: string,
  planner?: RunHead['planner'],
): RunHead {
  const head = runHead(sqlite, id)
  if (head && (planner ?? head.planner) === head.planner) return head
  throw new HttpError(
    404,
    'not_found',
    planner === 'workflow' ? 'Couldn’t find that run.' : 'Couldn’t find that orchestration.',
  )
}

export const isUnreadable = (run: Pick<RunHead, 'status' | 'pause_reason'>): boolean =>
  run.status === 'paused' && run.pause_reason === UNREADABLE

const ids = (sqlite: DatabaseSync, where: string): string[] =>
  sqlite
    .prepare(`SELECT id FROM orchestrations ${where} ORDER BY created_at DESC, id`)
    .all()
    .map((row) => row['id'] as string)
/** Ids only, so that a run nobody can read stops no other. The newest first. */
export const allRunIds = (sqlite: DatabaseSync): string[] => ids(sqlite, '')
export const liveRunIds = (sqlite: DatabaseSync): string[] =>
  ids(sqlite, "WHERE status NOT IN ('succeeded', 'finished_with_unresolved', 'stopped', 'failed')")

/** Whether it is still to be paused for what can't be read of it: not when it is over, stopping, or paused for that. */
const canBePaused = (head: RunHead | undefined): head is RunHead =>
  head !== undefined &&
  ['running', 'paused', 'finishing'].includes(head.status) &&
  !isUnreadable(head)

/** How long something may go wrong before the person has a say in it. */
export const LONG_MS = 10 * 60_000

/** SQL: the last word on whether an error of Score's own keeps the run `o` from going on, as a row of its history. */
export const STUCK_WORD =
  "(SELECT max(id) FROM orc_history WHERE orchestration_id = o.id AND kind IN ('stuck', 'unstuck'))"
/** Those that can go on, and so can be stuck. One that stops ends anyway, and one that can't be read waits for that. */
export const CAN_BE_STUCK =
  "o.status IN ('running', 'paused', 'finishing') AND o.pause_reason IS NOT 'unreadable'"

/** Since when that is so, once it has lasted long enough for the person to know. Stored, so that every list says the same. */
export function stuckSince(sqlite: DatabaseSync, id: string): string | undefined {
  const row = sqlite
    .prepare(
      `SELECT h.at FROM orchestrations o JOIN orc_history h ON h.id = ${STUCK_WORD}
       WHERE o.id = ? AND ${CAN_BE_STUCK} AND h.kind = 'stuck'`,
    )
    .get(id) as { at: string } | undefined
  return row && new Date(Date.parse(row.at) || 0).toISOString()
}

/** What a summary says of it: since when, and that it waits for the person. */
export const stuckIn = (sqlite: DatabaseSync, id: string) => {
  const since = stuckSince(sqlite, id)
  return {
    needs: since ? [{ kind: 'stuck' as const, since }] : [],
    shown: since ? { stuckSince: since } : {},
  }
}

/** Whether something of the run may still work, or was never confirmed to have ended. */
export const mayStillWork = (sqlite: DatabaseSync, id: string): boolean =>
  sqlite
    .prepare(
      `SELECT 1 FROM orc_attempts WHERE orchestration_id = ? AND (suspended = 0 AND state IN ('created', 'send_started', 'running')
         OR state = 'unknown' AND abandoned_at IS NULL) LIMIT 1`,
    )
    .get(id) !== undefined

/** False when nothing changed. Where it stood is kept, for `goOn`; a manual hold stays beside it. */
export function pauseUnreadable(ctx: Ctx, id: string): boolean {
  const head = runHead(ctx.sqlite, id)
  if (!canBePaused(head)) return false
  ctx.sqlite
    .prepare("UPDATE orchestrations SET status = 'paused', pause_reason = ? WHERE id = ?")
    .run(UNREADABLE, id)
  const was = { status: head.status, reason: head.pause_reason }
  addHistory(ctx.sqlite, id, 'paused', { reason: UNREADABLE, was }, ctx.now)
  touch(ctx, id)
  return true
}

/**
 * Back to where the run stood before it couldn't be read, also to a pause of another reason. What settles the run in this
 * same transaction pauses it again if it still can't be read.
 */
export function goOn(ctx: Ctx, head: RunHead): void {
  const { sqlite, now } = ctx
  const was = sqlite
    .prepare(
      `SELECT json_extract(detail, '$.was.status') AS status, json_extract(detail, '$.was.reason') AS reason
       FROM orc_history WHERE orchestration_id = ? AND kind = 'paused' AND detail LIKE '%"was":%'
       ORDER BY id DESC LIMIT 1`,
    )
    .get(head.id) as { status: RunHead['status']; reason: string | null } | undefined
  const status = was?.status ?? 'running'
  const [next, reason] =
    status === 'running' && head.manual_paused_at !== null
      ? ['paused', 'person']
      : [status, was?.reason ?? null]
  sqlite
    .prepare('UPDATE orchestrations SET status = ?, pause_reason = ? WHERE id = ?')
    .run(next, reason, head.id)
  addHistory(sqlite, head.id, 'resumed', { from: UNREADABLE }, now)
  bumpAdmission(sqlite)
  touch(ctx, head.id)
}

/**
 * Sends that nobody can settle, as the run they belong to can't be read: after a restart those that were under way, and one
 * whose own end couldn't be stored. They are never sent again; a run that is known to have begun is kept, so that it can be
 * watched and stopped.
 */
export function keepSends(
  ctx: Ctx,
  which: { run: string } | { attempt: string; began: string | null },
): void {
  const [column, id, began] =
    'run' in which ? ['orchestration_id', which.run, null] : ['id', which.attempt, which.began]
  const known = `COALESCE(run_id, ?2, (SELECT r.id FROM runs r WHERE r.score_turn_id = orc_attempts.turn_id LIMIT 1))`
  ctx.sqlite
    .prepare(
      `UPDATE orc_attempts SET run_id = ${known}, state = CASE WHEN ${known} IS NULL THEN 'unknown' ELSE 'running' END,
         unknown_reason = CASE WHEN ${known} IS NULL THEN 'crash_after_send_started' END, updated_at = ?1
       WHERE ${column} = ?3 AND state = 'send_started'`,
    )
    .run(ctx.now, began, id)
}
