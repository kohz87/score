import fc from 'fast-check'
import { expect, test } from 'vitest'
import { EXCHANGE_LIMITS } from '@score/contract'
import { jobLimitFor } from '../../src/domain/exchanges/budget.ts'
import { spendState, spendStateOfSession } from '../../src/runtimes/score/spend.ts'
import { upsertSession } from '../../src/runtimes/score/transcript.ts'
import { storeRun } from '../engines/engines-helpers.ts'
import { AT, closeAll, copyOf, engineSuite, rows, turnFor } from '../score/engine-helpers.ts'

// One sum behind every spending limit: before a turn is queued, before a call of a turn, before a call of a summary by hand.

engineSuite()

const at = (minute: number) => new Date(Date.parse(AT) + minute * 60_000).toISOString()
const usd = fc.option(
  fc.integer({ min: 0, max: 16 }).map((n) => n / 8),
  { freq: 6 },
)
const minute = fc.integer({ min: 1, max: 9 })
const call = fc.record({
  ...{ usd, minute },
  outcome: fc.constantFrom('ok', 'ok', 'failed', 'started', 'rejected'),
})

test('SP-a: a job’s limit counts turns and summaries by hand alike, whoever asks, and a missing cost of either', async () => {
  const seen = new Map<string, number>()
  await fc.assert(
    fc.asyncProperty(
      fc.array(fc.record({ usd, minute }), { maxLength: 3 }),
      fc.array(fc.array(call, { maxLength: 3 }), { maxLength: 3 }),
      fc.option(
        fc.integer({ min: 1, max: 40 }).map((n) => n / 8),
        { freq: 6 },
      ),
      fc.option(minute),
      async (turns, summaries, cap, accepted) => {
        const { db } = copyOf()
        const { sqlite } = db
        const jobId = String(
          rows(db, "SELECT id FROM jobs WHERE room_id = 'direct-builder'")[0]!['id'],
        )
        const session = { agentId: 'builder', sessionId: 's-1' }
        db.tx(() => upsertSession(sqlite, { ...session, roomId: 'direct-builder', jobId }, AT))
        const turn = (id: string, status: string, cost: number | null, end: string | null) => {
          const { turnId } = turnFor(db)
          storeRun(db, id, 'builder', 'score')
          sqlite
            .prepare(
              `UPDATE runs SET status = ?, cost_usd = ?, cost_kind = ?, ended_at = ?, session_id = 's-1',
                 score_turn_id = ? WHERE id = ?`,
            )
            .run(status, cost, cost === null ? 'unknown' : 'reported', end, turnId, id)
          sqlite
            .prepare("UPDATE message_runs SET run_id = ?, state = 'completed' WHERE turn_id = ?")
            .run(id, turnId)
        }
        turns.forEach((each, i) => turn(`sr_t${i}`, 'completed', each.usd, at(each.minute)))
        summaries.forEach((calls, i) => {
          storeRun(db, `sr_h${i}`, 'builder', 'score')
          sqlite
            .prepare("UPDATE runs SET session_id = 's-1', score_turn_id = NULL WHERE id = ?")
            .run(`sr_h${i}`)
          calls.forEach((each, n) =>
            sqlite
              .prepare(
                `INSERT INTO model_calls (run_id, n, purpose, provider_id, model, outcome, cost_usd, cost_kind, started_at, ended_at)
                 VALUES (?, ?, 'compact', 'example', 'm', ?, ?, ?, ?, ?)`,
              )
              .run(
                ...[`sr_h${i}`, n + 1, each.outcome],
                each.outcome === 'ok' ? each.usd : null,
                each.outcome === 'ok' && each.usd !== null ? 'reported' : 'unknown',
                ...[AT, each.outcome === 'started' ? null : at(each.minute)],
              ),
          )
        })
        turn('sr_now', 'running', null, null)
        sqlite
          .prepare('UPDATE jobs SET spend_cap_usd = ?, cost_unknown_accepted_at = ? WHERE id = ?')
          .run(cap, accepted === null ? null : at(accepted), jobId)

        const since = accepted ?? 0
        const made = summaries.flat()
        const missing =
          turns.some((each) => each.usd === null && each.minute > since) ||
          made.some(
            ({ outcome, usd: cost, minute: end }) =>
              (outcome === 'failed' || (outcome === 'ok' && cost === null)) && end > since,
          )
        const spent =
          turns.reduce((sum, each) => sum + (each.usd ?? 0), 0) +
          made.reduce((sum, each) => sum + (each.outcome === 'ok' ? (each.usd ?? 0) : 0), 0)
        const state = cap === null ? 'ok' : spent >= cap ? 'over' : missing ? 'unknown' : 'ok'
        expect(spendState(sqlite, 'sr_now')).toBe(state)
        expect(spendStateOfSession(sqlite, session)).toBe(state)
        // The next turn is reserved for, and a missing cost comes first.
        const limit =
          cap === null
            ? null
            : missing
              ? 'cost_unknown'
              : spent + EXCHANGE_LIMITS.turnEstimateUsd > cap
                ? 'spend_cap'
                : null
        expect(jobLimitFor(sqlite, jobId)).toBe(limit)
        seen.set(`${state} ${limit}`, (seen.get(`${state} ${limit}`) ?? 0) + 1)
        await closeAll()
      },
    ),
    { numRuns: 150 },
  )
  for (const each of ['ok null', 'ok spend_cap', 'over spend_cap', 'unknown cost_unknown'])
    expect(seen.get(each), each).toBeGreaterThan(3)
}, 60_000)
