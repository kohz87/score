import type { Approval, ApprovalChoice, ListAnswer } from '@score/contract'
import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { ScoreDb } from '../db/index.ts'
import { HttpError } from '../errors.ts'
import type { Ingest } from '../hub/ingest.ts'
import { redactBounded } from '../redact.ts'
import type { ApprovalOutbox } from './approval-outbox.ts'
import { pressList } from './approval-lists.ts'
import {
  actionable,
  approvalDraft,
  approvalView,
  readApprovalRow,
  readDelivery,
  refreshApproval,
  routeFeature,
} from './approval-store.ts'

export interface DecideApprovalDeps {
  db: ScoreDb
  ingest: Ingest
  outbox: ApprovalOutbox
  disabled: () => readonly string[]
  clock?: () => number
}

/**
 * The person's answer to an approval, from wherever they gave it: one set of rules, and it counts once. `also` sees the
 * question as it is now, in the transaction that takes the answer; when it throws, nothing is decided.
 */
export async function decideApproval(
  { ingest, outbox, disabled, clock = Date.now }: DecideApprovalDeps,
  asked: {
    approvalId: string
    choice: ApprovalChoice
    note?: string | undefined
    list?: ListAnswer
  },
  also?: (sqlite: DatabaseSync, current: Approval, now: string) => void,
): Promise<Approval> {
  const { approvalId, choice, note, list = {} } = asked
  let result: Approval | undefined
  let producerId: string | undefined
  await ingest.submit({
    source: 'approval-decision',
    identity: randomUUID(),
    apply({ sqlite, now }) {
      const row = readApprovalRow(sqlite, approvalId)
      if (!row?.visible) throw new HttpError(404, 'not_found', 'Couldn’t find that approval.')
      const feature = routeFeature(row)
      if (feature && disabled().includes(feature))
        throw new HttpError(
          403,
          'feature_disabled',
          'Answering approvals from Score is turned off.',
        )
      const options = { now: clock(), disabled: disabled() }
      const current = approvalView(sqlite, row, options)
      also?.(sqlite, current, now)
      const delivery = readDelivery(sqlite, approvalId)
      if (!actionable(sqlite, row, options) || (delivery && delivery.choice !== choice))
        throw new HttpError(409, 'conflict', 'This approval can’t take that decision.', current)
      if (!row.choices.includes(choice))
        throw new HttpError(400, 'validation_error', 'That choice isn’t offered for this approval.')
      // An answer that is sent once more was ticked the first time.
      if (!delivery) pressList(sqlite, current, choice, list)
      if (delivery)
        sqlite
          .prepare(
            `UPDATE approval_deliveries SET state = 'intent', cycle = cycle + 1, cycle_attempts = 0, next_attempt_at = NULL, error = NULL, lease_id = NULL, lease_until = NULL, updated_at = ? WHERE id = ?`,
          )
          .run(now, delivery.id)
      else
        sqlite
          .prepare(
            `INSERT INTO approval_deliveries (id, approval_id, choice, note, route, producer_id, state, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'intent', ?, ?)`,
          )
          .run(
            randomUUID(),
            row.id,
            choice,
            note === undefined ? null : redactBounded(note, 2000).slice(0, 500),
            row.target_kind === 'gateway_request' ? 'bridge' : 'port',
            row.target_kind === 'gateway_request' ? row.producer_id : null,
            now,
            now,
          )
      producerId =
        row.target_kind === 'gateway_request' ? (row.producer_id ?? undefined) : undefined
      refreshApproval(sqlite, row.id, now)
      result = approvalView(sqlite, readApprovalRow(sqlite, row.id)!, options)
      return approvalDraft(sqlite, row.id, options)
    },
  })
  outbox.wake(producerId)
  return result!
}
