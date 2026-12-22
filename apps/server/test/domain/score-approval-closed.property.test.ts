import type { ApprovalChoice } from '@score/contract'
import fc from 'fast-check'
import { beforeEach, expect, test } from 'vitest'
import {
  closeRunApprovals,
  expireApprovals,
  respondRunApproval,
} from '../../src/domain/approval-runs.ts'
import { finishDelivery } from '../../src/domain/approval-outbox.ts'
import { approvalView, readApprovalRow, readDelivery } from '../../src/domain/approval-store.ts'
import { insertApproval, mutate } from '../../src/domain/approval-writes.ts'
import type { ScoreDb } from '../../src/db/index.ts'
import { migrated, NOW, storeRun } from '../engines/engines-helpers.ts'

// The review of RT.R3-1, findings 2 and 4: what the functions of the ledger make of a Score agent's approval.

const END = new Date(Date.parse(NOW) + 3600_000).toISOString()
const place = { kind: 'docker', network: true, folder: '/work/example' } as const
let db: ScoreDb
let count = 0

beforeEach(() => {
  db = migrated()
  storeRun(db, 'run', 'builder', 'score')
})

/** One approval that waits, with a delivery on its way when a person has answered. */
function ask(origin: 'score-agent' | 'score-run', choice: ApprovalChoice | null): string {
  const id = `a-${(count += 1)}`
  db.tx((sqlite) => {
    mutate(sqlite, NOW, {}, () => {
      insertApproval(sqlite, {
        id,
        origin,
        target_kind: origin === 'score-agent' ? 'score_tool' : 'run_request',
        profile: 'builder',
        session_key: 'run',
        run_id: 'run',
        request_id: id,
        command_digest: 'a'.repeat(64),
        command: 'pnpm build',
        description: 'Runs a build',
        choices: ['once', 'session', 'deny'],
        created_at: NOW,
        expires_at: END,
        ...(origin === 'score-agent' ? { place, grant_text: 'This command, in this chat' } : {}),
      })
    })
    if (choice)
      sqlite
        .prepare(
          `INSERT INTO approval_deliveries (id, approval_id, choice, route, state, created_at, updated_at)
           VALUES (?, ?, ?, 'port', 'delivering', ?, ?)`,
        )
        .run(`d-${id}`, id, choice, NOW, NOW)
  })
  return id
}
const row = (id: string) => readApprovalRow(db.sqlite, id)!

test('an answer that is delivered after the end changes nothing, and is not called applied', () => {
  for (const close of [
    () => db.tx((sqlite) => expireApprovals(sqlite, END)),
    () => db.tx((sqlite) => closeRunApprovals(sqlite, 'run', END)),
  ]) {
    const id = ask('score-agent', 'once')
    close()
    const before = row(id)
    db.tx((sqlite) => finishDelivery(sqlite, readDelivery(sqlite, id)!, 'applied', END))
    const { status, decision_choice, closed_reason } = row(id)
    expect({ decision_choice, closed_reason }).toEqual({
      decision_choice: null,
      closed_reason: before.closed_reason,
    })
    expect(status).not.toBe('approved')
    expect(readDelivery(db.sqlite, id)!.state).toBe('not_pending')
  }
})

test('a Hermes approval still takes an answer that comes after its end', () => {
  const id = ask('score-run', 'once')
  db.tx((sqlite) => expireApprovals(sqlite, END))
  db.tx((sqlite) => finishDelivery(sqlite, readDelivery(sqlite, id)!, 'applied', END))
  expect(row(id)).toMatchObject({ status: 'approved', decision_choice: 'once' })
})

test('in any order of end, delivery and choice, an ended approval never becomes an answered one', () => {
  const step = fc.constantFrom('expire', 'close', 'applied', 'not_pending', 'failed', 'choice')
  fc.assert(
    fc.property(
      fc.constantFrom<ApprovalChoice>('once', 'session', 'deny'),
      fc.array(step, { minLength: 1, maxLength: 6 }),
      (choice, steps) => {
        const id = ask('score-agent', choice)
        let ended: string | null = null
        for (const kind of steps) {
          db.tx((sqlite) => {
            if (kind === 'expire') expireApprovals(sqlite, END)
            else if (kind === 'close') closeRunApprovals(sqlite, 'run', END)
            else if (kind === 'choice')
              respondRunApproval(sqlite, 'builder', 'run', id, choice, END)
            else finishDelivery(sqlite, readDelivery(sqlite, id)!, kind, END)
          })
          const now = row(id)
          if (ended !== null) {
            expect(now.decision_choice).toBeNull()
            expect(now.closed_reason).toBe(ended)
            expect(['approved', 'denied']).not.toContain(now.status)
            expect(readDelivery(db.sqlite, id)!.state).not.toBe('applied')
          } else if (now.decision_choice === null) ended = now.closed_reason
        }
      },
    ),
    { numRuns: 150 },
  )
})

test('the card says where the call was asked to run and what “session” covers, as stored', () => {
  const id = ask('score-agent', null)
  // The agent's own settings are not what the card shows, so nothing here has a profile at all.
  expect(approvalView(db.sqlite, row(id))).toMatchObject({
    origin: 'score-agent',
    sandbox: place,
    grant: 'This command, in this chat',
    // Nothing can answer it before RT.R3-7.
    actionable: false,
  })
  const other = approvalView(db.sqlite, row(ask('score-run', null)))
  expect(other).not.toHaveProperty('sandbox')
  expect(other).not.toHaveProperty('grant')
})
