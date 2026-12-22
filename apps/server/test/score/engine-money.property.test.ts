import fc from 'fast-check'
import { expect, test } from 'vitest'
import { runTotals, type CallRow } from '../../src/runtimes/score/run-totals.ts'
import { spendState } from '../../src/runtimes/score/spend.ts'
import type { PriceCall, RunTurn, Usage } from '../../src/runtimes/score/types.ts'
import { storeRun } from '../engines/engines-helpers.ts'
import { runTurn as realTurn } from '../../src/runtimes/score/loop.ts'
import {
  copyOf,
  ended,
  engineOn,
  engineSuite,
  realClock,
  rows,
  turnFor,
  USAGE,
} from './engine-helpers.ts'

engineSuite()

const tokens = fc.option(fc.nat({ max: 1000 }))
/** Eighths add up without rounding. */
const usd = fc.nat({ max: 100 }).map((n) => n / 8)
const call: fc.Arbitrary<CallRow> = fc.oneof(
  fc.record({
    outcome: fc.constant('ok' as const),
    costKind: fc.constantFrom('reported' as const, 'estimated' as const),
    costUsd: usd,
    inputTokens: tokens,
    outputTokens: tokens,
  }),
  fc.record({
    outcome: fc.constantFrom('started', 'ok', 'rejected', 'rejected', 'failed', 'cancelled'),
    costKind: fc.constant('unknown' as const),
    costUsd: fc.constant(null),
    inputTokens: fc.constant(null),
    outputTokens: fc.constant(null),
  }),
)

test('13 #19: the totals agree with a slow model, and an unknown run never has an amount', () => {
  fc.assert(
    fc.property(fc.array(call, { maxLength: 6 }), (calls) => {
      let [kind, cost]: [string, number | null] = ['none', 0]
      let input: number | null = 0
      let output: number | null = 0
      for (const row of calls) {
        if (row.outcome === 'rejected') continue
        if (row.costKind === 'unknown') kind = 'unknown'
        else if (row.costKind === 'estimated' && kind !== 'unknown') kind = 'estimated'
        else if (kind === 'none') kind = 'reported'
        cost = kind === 'unknown' ? null : cost! + row.costUsd!
        input = input === null || row.inputTokens === null ? null : input + row.inputTokens
        output = output === null || row.outputTokens === null ? null : output + row.outputTokens
      }
      const totals = runTotals(calls)
      expect(totals).toEqual({
        costKind: kind === 'none' ? 'estimated' : kind,
        costUsd: cost,
        inputTokens: input,
        outputTokens: output,
      })
      expect(totals.costKind === 'unknown').toBe(totals.costUsd === null)
    }),
    { numRuns: 500 },
  )
})

test('spend: the cap, an unknown cost, an accepted one, and what this run cost itself', () => {
  const made = copyOf()
  const { db } = made
  const add = (id: string, status: string, cost: number | null) => {
    const { turnId } = turnFor(db)
    storeRun(db, id, 'builder', 'score')
    db.sqlite
      .prepare(
        "UPDATE runs SET status = ?, cost_usd = ?, cost_kind = ?, ended_at = '2026-12-22T01:00:00.000Z' WHERE id = ?",
      )
      .run(status, cost, cost === null ? 'unknown' : 'reported', id)
    db.sqlite.prepare('UPDATE message_runs SET run_id = ? WHERE turn_id = ?').run(id, turnId)
  }
  const job = (set: string) =>
    db.sqlite.exec(`UPDATE jobs SET ${set} WHERE room_id = 'direct-builder'`)
  const state = () => spendState(db.sqlite, 'sr_now')
  add('sr_now', 'running', null)
  add('sr_old', 'completed', 1)
  add('sr_unknown', 'failed', null)
  expect(state()).toBe('ok')
  job('spend_cap_usd = 2')
  expect(state()).toBe('unknown')
  job("cost_unknown_accepted_at = '2026-12-22T02:00:00.000Z'")
  expect(state()).toBe('ok')
  const own = db.sqlite.prepare(
    `INSERT INTO model_calls (run_id, n, purpose, provider_id, model, outcome, cost_usd, cost_kind, started_at)
     VALUES ('sr_now', ?, 'turn', 'example', 'm', 'ok', ?, 'reported', '2026-12-22T00:00:00.000Z')`,
  )
  own.run(1, 0.5)
  expect(state()).toBe('ok')
  own.run(2, 0.5)
  expect(state()).toBe('over')
})

test('spend: an own call of unknown cost stops the run until it is accepted, and a rejected one doesn’t', () => {
  const made = copyOf()
  const { db } = made
  const { turnId } = turnFor(db)
  storeRun(db, 'sr_now', 'builder', 'score')
  db.sqlite.prepare('UPDATE message_runs SET run_id = ? WHERE turn_id = ?').run('sr_now', turnId)
  const at = (minute: number) => new Date(Date.UTC(2026, 11, 22, 1, minute)).toISOString()
  const insert = db.sqlite.prepare(
    `INSERT INTO model_calls (run_id, n, purpose, provider_id, model, outcome, cost_usd, cost_kind, started_at, ended_at)
     VALUES ('sr_now', ?, 'turn', 'example', 'm', ?, ?, ?, ?, ?)`,
  )
  const minute = fc.integer({ min: 0, max: 20 })
  fc.assert(
    fc.property(
      fc.array(fc.record({ row: call, start: minute, takes: minute }), { maxLength: 5 }),
      fc.option(usd.map((n) => n + 1 / 8)),
      fc.option(minute),
      (calls, cap, accepted) => {
        db.sqlite.exec('DELETE FROM model_calls')
        for (const [i, { row, start, takes }] of calls.entries()) {
          const end = row.outcome === 'started' ? null : at(start + takes)
          // An estimate would need a price list; the sum doesn't ask for the kind.
          const kind = row.costUsd === null ? 'unknown' : 'reported'
          insert.run(i + 1, row.outcome, row.costUsd, kind, at(start), end)
        }
        db.sqlite
          .prepare(
            "UPDATE jobs SET spend_cap_usd = ?, cost_unknown_accepted_at = ? WHERE room_id = 'direct-builder'",
          ) // prettier-ignore
          .run(cap, accepted === null ? null : at(accepted))
        const cost = calls.reduce((sum, { row }) => sum + (row.costUsd ?? 0), 0)
        const unknown = calls.some(({ row, start, takes }) => {
          // One that still runs is no unknown cost yet: a helper beside this one may be at it (RT.R4-7).
          return (
            !['rejected', 'started'].includes(row.outcome) &&
            row.costUsd === null &&
            (accepted === null || start + takes > accepted)
          )
        })
        expect(spendState(db.sqlite, 'sr_now')).toBe(
          cap === null ? 'ok' : cost >= cap ? 'over' : unknown ? 'unknown' : 'ok',
        )
      },
    ),
    { numRuns: 300 },
  )
})

test('under a cap a call of unknown cost is the last one, without a cap it is tried again', async () => {
  for (const cap of [null, 1]) {
    const made = copyOf()
    const { db } = made
    db.sqlite.prepare("UPDATE jobs SET spend_cap_usd = ? WHERE room_id = 'direct-builder'").run(cap)
    const { engine, provider } = engineOn(made, {
      runTurn: realTurn,
      clock: { now: Date.now, sleep: (ms, signal) => realClock.sleep(ms > 5000 ? ms : 1, signal) },
      scripts: (_, n) =>
        n === 1
          ? [{ fail: 'incomplete' }]
          : [
              { event: { kind: 'text', text: 'Hi.' } },
              { event: { kind: 'finish', reason: 'stop', calls: [], usage: USAGE, state: null } },
            ],
    })
    const run = await ended(db, (await engine.startRun(turnFor(db))).runId)
    expect(provider.requests).toHaveLength(cap === null ? 2 : 1)
    expect(run['status']).toBe(cap === null ? 'completed' : 'failed')
    if (cap !== null) expect(run['error']).toContain('spending limit')
  }
})

test('a price or a usage that makes no sense is an unknown cost, and the reply stays', async () => {
  const odd: [PriceCall, Usage | null][] = [
    [
      () => {
        throw new Error('no table')
      },
      USAGE,
    ],
    [() => ({ kind: 'reported', usd: Number.NaN, priceVersion: null }), USAGE],
    [
      ({ usage }) =>
        usage ? { kind: 'reported', usd: 1, priceVersion: null } : { kind: 'unknown' },
      { ...USAGE, input: 1.5 },
    ],
  ]
  for (const [priceCall, usage] of odd) {
    const made = copyOf()
    const { engine } = engineOn(made, {
      priceCall,
      scripts: () => [
        { event: { kind: 'text', text: 'Hi.' } },
        { event: { kind: 'finish', reason: 'stop', calls: [], usage, state: null } },
      ],
    })
    const { runId } = await engine.startRun(turnFor(made.db))
    expect(await ended(made.db, runId)).toMatchObject({
      status: 'completed',
      output: 'Hi.',
      cost_usd: null,
      cost_kind: 'unknown',
    })
  }
})

test('a run of several calls: rejected ones cost nothing, and the model that answered is named', async () => {
  const made = copyOf()
  const runTurn: RunTurn = async (_, { store }) => {
    const target = { providerId: 'example', model: 'large', windowTokens: null }
    await store.endCall(await store.beginCall(target), { outcome: 'rejected', code: 'overloaded' })
    const n = await store.beginCall({ ...target, model: 'small' })
    await store.commitStep(n, { text: 'Hi.', usage: USAGE })
    // Only a call that is still open can end.
    await store.endCall(n, { outcome: 'failed', code: 'network' })
    return { status: 'completed', code: null, leftOutTurns: 0 }
  }
  const { runId } = await engineOn(made, { runTurn }).engine.startRun(turnFor(made.db))
  expect(await ended(made.db, runId)).toMatchObject({
    cost_usd: 0.25,
    model: 'small',
    input_tokens: 100,
  })
  expect(rows(made.db, 'SELECT n, outcome FROM model_calls ORDER BY n')).toEqual([
    { n: 1, outcome: 'rejected' },
    { n: 2, outcome: 'ok' },
  ])
})
