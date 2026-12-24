import { randomBytes } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { Trigger } from '@score/contract'
import { z } from 'zod'
import type { Sealer } from '../../auth/sealing.ts'
import { HttpError } from '../../errors.ts'
import { parseArgsTemplate } from './report-back.ts'
import { assertReportsBack, assertTarget } from './trigger-target.ts'
import { context, live, row, RowSchema, toTrigger } from './trigger-rows.ts'
import { newWebhookSecret } from './signature.ts'

// A trigger's lifecycle: listing, creation with its retry answer, update, deletion, and secret read/rotation.

/** How long a repeated, identical create is taken for a retry of the first. */
const RETRY_MINUTES = 10

export function listTriggers(sqlite: DatabaseSync, origin: string | null): Trigger[] {
  return z
    .array(RowSchema)
    .parse(
      sqlite
        .prepare('SELECT * FROM triggers WHERE deleted_at IS NULL ORDER BY created_at, id')
        .all(),
    )
    .map((item) => toTrigger(sqlite, item, origin))
}

export function createTrigger(
  sqlite: DatabaseSync,
  seal: Sealer,
  req: Pick<Trigger, 'name' | 'app' | 'mapping' | 'template' | 'reportBack'> & {
    teamRoomId?: string | null
    agentId?: string | null
    closeWhenAnswered?: boolean
  },
  origin: string | null,
  now: string,
): { trigger: Trigger; secret: string } {
  if (req.reportBack.mode !== 'off') parseArgsTemplate(req.reportBack.args)
  const target = { agent_id: req.agentId ?? null, team_room_id: req.teamRoomId ?? null }
  assertTarget(sqlite, target, req.reportBack.mode !== 'off')
  // A create that is retried (the first answer was lost) must not leave a second trigger nobody knows: the same request
  // within a few minutes, on a trigger nobody has called yet, answers with that trigger and its secret again.
  const since = new Date(Date.parse(now) - RETRY_MINUTES * 60_000).toISOString()
  const same = z.array(RowSchema).parse(
    sqlite
      .prepare(
        `SELECT * FROM triggers WHERE deleted_at IS NULL AND last_called_at IS NULL AND created_at >= ?
             AND name = ? AND app = ? AND mapping = ? AND template = ? AND report_back = ? AND team_room_id IS ?
             AND agent_id IS ? AND close_when_answered = ?`,
      )
      .all(
        since,
        req.name,
        req.app,
        JSON.stringify(req.mapping),
        req.template,
        JSON.stringify(req.reportBack),
        ...[target.team_room_id, target.agent_id],
        req.closeWhenAnswered ? 1 : 0,
      ),
  )[0]
  if (same) {
    const again = seal.unseal(same.secret_sealed, context(same.id))
    if (again) return { trigger: toTrigger(sqlite, same, origin), secret: again }
  }
  const id = `trg_${randomBytes(12).toString('hex')}`
  const secret = newWebhookSecret()
  sqlite
    .prepare(
      `INSERT INTO triggers (id, name, app, secret_sealed, mapping, template, report_back, created_at, updated_at, team_room_id,
                             agent_id, close_when_answered)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      id,
      req.name,
      req.app,
      seal.seal(secret, context(id)),
      JSON.stringify(req.mapping),
      req.template,
      JSON.stringify(req.reportBack),
      ...[now, now],
      ...[target.team_room_id, target.agent_id],
      req.closeWhenAnswered ? 1 : 0,
    )
  return { trigger: toTrigger(sqlite, row(sqlite, id)!, origin), secret }
}

export function updateTrigger(
  sqlite: DatabaseSync,
  id: string,
  change: Partial<
    Pick<
      Trigger,
      | 'name'
      | 'app'
      | 'mapping'
      | 'template'
      | 'reportBack'
      | 'teamRoomId'
      | 'agentId'
      | 'closeWhenAnswered'
    >
  >,
  origin: string | null,
  now: string,
): Trigger {
  const current = toTrigger(sqlite, live(sqlite, id), origin)
  const next = { ...current, ...change }
  if (next.reportBack.mode !== 'off') parseArgsTemplate(next.reportBack.args)
  // Naming an agent or a team clears the other.
  if (change.agentId) next.teamRoomId = null
  else if (change.teamRoomId !== undefined) next.agentId = null
  const target = { agent_id: next.agentId, team_room_id: next.teamRoomId }
  const reportsBack = next.reportBack.mode !== 'off'
  // One whose agent or team is gone can still be renamed.
  if (change.agentId !== undefined || change.teamRoomId !== undefined)
    assertTarget(sqlite, target, reportsBack)
  else if (change.reportBack !== undefined) assertReportsBack(sqlite, target, reportsBack)
  sqlite
    .prepare(
      `UPDATE triggers SET name = ?, app = ?, mapping = ?, template = ?, report_back = ?, team_room_id = ?,
         agent_id = ?, close_when_answered = ?, updated_at = ? WHERE id = ?`,
    )
    .run(
      next.name,
      next.app,
      JSON.stringify(next.mapping),
      next.template,
      JSON.stringify(next.reportBack),
      ...[target.team_room_id, target.agent_id],
      next.closeWhenAnswered ? 1 : 0,
      now,
      id,
    )
  return toTrigger(sqlite, row(sqlite, id)!, origin)
}

/** The full secret again (a paired browser only: the route checks that). */
export function triggerSecret(sqlite: DatabaseSync, seal: Sealer, id: string): string {
  const secret = seal.unseal(live(sqlite, id).secret_sealed, context(id))
  if (!secret)
    throw new HttpError(
      500,
      'secret_unreadable',
      'This trigger’s secret can’t be read on this machine. Rotate it.',
    )
  return secret
}

export function rotateTrigger(sqlite: DatabaseSync, seal: Sealer, id: string, now: string): string {
  live(sqlite, id)
  const secret = newWebhookSecret()
  sqlite
    .prepare('UPDATE triggers SET secret_sealed = ?, updated_at = ? WHERE id = ?')
    .run(seal.seal(secret, context(id)), now, id)
  return secret
}

export function deleteTrigger(sqlite: DatabaseSync, id: string, now: string): void {
  live(sqlite, id)
  sqlite
    .prepare('UPDATE triggers SET deleted_at = ?, updated_at = ? WHERE id = ?')
    .run(now, now, id)
}
