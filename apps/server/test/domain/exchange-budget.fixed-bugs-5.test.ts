import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { EXCHANGE_LIMITS } from '@score/contract'
import fc from 'fast-check'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { migrate, openDatabase, type ScoreDb } from '../../src/db/index.ts'
import { jobLimitFor } from '../../src/domain/exchanges/budget.ts'

// 11.12a (4564a0b1): the spend cap reserves for queued turns as well as running ones, so parallel hand-offs can't all
// pass it.
let dir: string
let db: ScoreDb
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'score-budget-'))
  db = openDatabase(join(dir, 'score.db'))
  migrate(db, fileURLToPath(new URL('../../migrations/', import.meta.url)))
  // Only the rows jobLimitFor reads are made: the message and run tables they point at are left out.
  db.sqlite.exec('PRAGMA foreign_keys = OFF')
  db.sqlite
    .prepare(
      `INSERT INTO rooms (id, name, kind, members, created_at, updated_at, role, routing)
       VALUES ('room-1', 'Team', 'room', '[]', 'now', 'now', 'room', 'exchanges')`,
    )
    .run()
})
afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

let counter = 0
function addJob(cap: number | null, turnLimit = 1000): string {
  const id = `job-${counter++}`
  db.sqlite
    .prepare(
      `INSERT INTO jobs (id, room_id, title, session_scheme, exchange_budget, job_turn_limit, spend_cap_usd, created_at, updated_at)
       VALUES (?, 'room-1', 'A job', 'job', 8, ?, ?, 'now', 'now')`,
    )
    .run(id, turnLimit, cap)
  return id
}
function addTurn(jobId: string, state: string, purpose: string | null = null): void {
  const id = `m-${counter++}`
  db.sqlite
    .prepare(
      `INSERT INTO message_runs (message_id, room_id, agent_id, chain_id, hop, turn_id, parent_message_id, input, agents, state, created_at, job_id, purpose)
       VALUES (?, 'room-1', 'builder', ?, 0, ?, ?, 'x', '[]', ?, 'now', ?, ?)`,
    )
    .run(id, id, `t-${id}`, id, state, jobId, purpose)
}

test('with n turns queued or running, the cap holds exactly when (n + 1) turn estimates would pass it', () => {
  const unit = EXCHANGE_LIMITS.turnEstimateUsd
  fc.assert(
    fc.property(
      fc.integer({ min: 0, max: 6 }),
      fc.integer({ min: 0, max: 6 }),
      fc.integer({ min: 1, max: 40 }),
      (pending, active, tenths) => {
        const cap = tenths / 4
        const job = addJob(cap)
        for (let i = 0; i < pending; i++) addTurn(job, 'pending')
        for (let i = 0; i < active; i++) addTurn(job, 'active')
        // Settled turns and background (purpose) turns are not reserved for.
        addTurn(job, 'completed')
        addTurn(job, 'pending', 'summary')
        const reserved = (pending + active + 1) * unit
        expect(jobLimitFor(db.sqlite, job), `${pending}+${active} cap ${cap}`).toBe(
          reserved > cap ? 'spend_cap' : null,
        )
      },
    ),
    { numRuns: 100 },
  )
})

test('queued turns alone are enough to stop one more hand-off; no cap means no spend limit', () => {
  const unit = EXCHANGE_LIMITS.turnEstimateUsd
  const capped = addJob(unit * 2)
  expect(jobLimitFor(db.sqlite, capped)).toBeNull()
  addTurn(capped, 'pending')
  expect(jobLimitFor(db.sqlite, capped)).toBeNull()
  addTurn(capped, 'pending')
  expect(jobLimitFor(db.sqlite, capped)).toBe('spend_cap')
  const open = addJob(null)
  for (let i = 0; i < 5; i++) addTurn(open, 'pending')
  expect(jobLimitFor(db.sqlite, open)).toBeNull()
})
