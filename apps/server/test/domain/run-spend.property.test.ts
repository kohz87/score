import { CostKindSchema, RuntimeSchema, type CostKind } from '@score/contract'
import fc from 'fast-check'
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest'
import type { ScoreDb } from '../../src/db/index.ts'
import { RunStatusSchema, terminalStatuses } from '../../src/domain/engine/run-records.ts'
import { computeReports } from '../../src/domain/reports.ts'
import { computeTrend, trendWindow } from '../../src/domain/reports-trend.ts'
import { mergeSpend, runSpendInWindow } from '../../src/domain/run-spend.ts'
import { openMigrated, tempDir } from '../orchestration/harness-db.ts'

// Row R2.5 (design 13 #19, the report part): a report never shows the known part of a cost as the whole.

let tmp: ReturnType<typeof tempDir>
let db: ScoreDb
beforeAll(() => {
  tmp = tempDir('run-spend-')
  db = openMigrated(tmp.dir)
})
afterAll(() => {
  db.close()
  tmp.cleanup()
})
beforeEach(() => void db.sqlite.exec('DELETE FROM runs'))

const from = Date.parse('2026-03-10T00:00:00.000Z')
const to = Date.parse('2026-03-10T23:59:59.999Z')
const AGENTS = ['builder', 'designer', 'lead', 'reviewer']
/** A runtime an older or newer version stored and this one doesn't know. */
const FORGOTTEN = 'forgotten-engine'

interface Run {
  agentId: string
  runtime: string
  status: (typeof RunStatusSchema.options)[number]
  costUsd: number | null
  costKind: CostKind | null
  startedAt: number
  endedAt?: number
}
const codex = (over: Partial<Run> = {}): Run => ({
  agentId: 'builder',
  runtime: 'codex',
  status: 'completed',
  costUsd: null,
  costKind: 'unknown',
  startedAt: from + 1000,
  ...over,
})
const iso = (ms: number) => new Date(ms).toISOString()
const isOpen = (run: Run) => !(terminalStatuses as readonly string[]).includes(run.status)
function store(runs: Run[]) {
  const insert = db.sqlite.prepare(
    `INSERT INTO runs (id, profile, origin, status, started_at, ended_at, updated_at, runtime, cost_usd, cost_kind)
     VALUES (?, ?, 'score', ?, ?, ?, ?, ?, ?, ?)`,
  )
  db.tx(() => {
    db.sqlite.exec('DELETE FROM runs')
    for (const [i, run] of runs.entries()) {
      const end = iso(run.endedAt ?? run.startedAt + 1000)
      insert.run(
        `r${i}`,
        run.agentId,
        run.status,
        iso(run.startedAt),
        isOpen(run) ? null : end,
        end,
        run.runtime,
        run.costUsd,
        run.costKind,
      )
    }
  })
}
const read = (runs: Run[]) => {
  store(runs)
  return runSpendInWindow(db.sqlite, from, to)
}

/** The slow model: one agent's runs, one at a time, straight from the rules of the brief. */
function model(runs: Run[], agentId: string) {
  const mine = runs.filter(
    (run) =>
      run.agentId === agentId &&
      run.runtime !== 'hermes' &&
      run.startedAt >= from &&
      run.startedAt <= to,
  )
  if (mine.length === 0) return undefined
  let knownUsd = 0
  let unknownRuns = 0
  let openRuns = 0
  let priced = 0
  let estimated = false
  for (const run of mine) {
    if (run.runtime === FORGOTTEN) unknownRuns++
    else if (run.costUsd !== null && run.costKind !== 'unknown') {
      knownUsd += run.costUsd
      priced++
      if (run.costKind === 'estimated') estimated = true
    } else if (isOpen(run)) openRuns++
    else unknownRuns++
  }
  const known = mine.filter((run) => run.runtime !== FORGOTTEN)
  const newest = Math.max(...known.map((run) => run.startedAt))
  const basis: CostKind = estimated
    ? 'estimated'
    : priced === 0 && unknownRuns + openRuns > 0
      ? 'unknown'
      : 'reported'
  return {
    knownUsd,
    unknownRuns,
    openRuns,
    basis,
    runtimes: known.filter((run) => run.startedAt === newest).map((run) => run.runtime),
  }
}

// 1/1024 dollars: sums are exact, so nothing hides behind a tolerance.
const usd = fc.integer({ min: 0, max: 5000 }).map((n) => n / 1024)
const runModel = {
  agentId: fc.constantFrom(...AGENTS),
  runtime: fc.constantFrom(...RuntimeSchema.options, FORGOTTEN),
  status: fc.constantFrom(...RunStatusSchema.options),
  costUsd: fc.option(usd),
  costKind: fc.constantFrom(null, ...CostKindSchema.options),
  startedAt: fc.oneof(
    fc.constantFrom(from - 1, from, to, to + 1),
    fc.integer({ min: from - 3_600_000, max: to + 3_600_000 }),
  ),
}
const runArb: fc.Arbitrary<Run> = fc.record(runModel)

test('known sum, number of unknown runs and basis are those of a run-by-run count', () => {
  fc.assert(
    fc.property(fc.array(runArb, { maxLength: 25 }), (runs) => {
      const found = new Map(read(runs).map((item) => [item.agentId, item]))
      for (const agentId of AGENTS) {
        const expected = model(runs, agentId)
        const item = found.get(agentId)
        if (!expected) {
          expect(item).toBeUndefined()
          continue
        }
        const { runtimes, ...rest } = expected
        expect(item).toMatchObject(rest)
        if (runtimes.length === 0) expect(item).not.toHaveProperty('runtime')
        else expect(runtimes).toContain(item!.runtime)
      }
    }),
    { numRuns: 150 },
  )
})

test('no row and no total of a report hides a run without a cost, and the total is the sum of its rows', () => {
  const hermesArb = fc.dictionary(fc.constantFrom(...AGENTS), fc.option(usd))
  const ranArb = fc.dictionary(fc.constantFrom(...AGENTS), fc.integer({ min: 1, max: 9 }))
  fc.assert(
    fc.property(fc.array(runArb, { maxLength: 25 }), hermesArb, ranArb, (runs, hermes, ran) => {
      const hermesRuns = new Map(Object.entries(ran))
      const own = read(runs)
      const { byAgent, totals } = computeReports({
        range: 'today',
        now: to,
        tz: 'UTC',
        agentIds: AGENTS,
        runs: [],
        approvals: [],
        facts: { tasks: [], spendUsd: mergeSpend(hermes, own, AGENTS, { hermesRuns }) },
      })
      for (const row of byAgent) {
        const mine = model(runs, row.agentId)
        const session = Object.hasOwn(hermes, row.agentId) ? hermes[row.agentId]! : 0
        const silent = Object.hasOwn(hermes, row.agentId) ? 0 : (hermesRuns.get(row.agentId) ?? 0)
        const missing = (mine?.unknownRuns ?? 0) + (session === null ? 1 : silent)
        const open = mine?.openRuns ?? 0
        const known = (mine?.knownUsd ?? 0) + (session ?? 0)
        expect(row.spendUnknownRuns ?? 0).toBe(missing)
        expect(row.spendOpenRuns ?? 0).toBe(open)
        if (row.spendUsd === null) {
          expect(missing + open).toBeGreaterThan(0)
          expect(known).toBe(0)
        } else expect(row.spendUsd).toBeCloseTo(known, 5)
        // Nothing known is never shown as $0.
        if (missing + open > 0 && known === 0 && (mine === undefined || mine.basis === 'unknown'))
          expect(row.spendUsd).toBeNull()
        expect(row.runtime).toBe(own.find((item) => item.agentId === row.agentId)?.runtime)
      }
      const amounts = byAgent.flatMap((row) => (row.spendUsd === null ? [] : [row.spendUsd]))
      if (amounts.length === 0) expect(totals.spendUsd).toBeNull()
      else
        expect(totals.spendUsd).toBeCloseTo(
          amounts.reduce((a, b) => a + b, 0),
          9,
        )
      expect(totals.spendUnknownRuns ?? 0).toBe(
        byAgent.reduce((sum, row) => sum + (row.spendUnknownRuns ?? 0), 0),
      )
      expect(totals.spendOpenRuns ?? 0).toBe(
        byAgent.reduce((sum, row) => sum + (row.spendOpenRuns ?? 0), 0),
      )
    }),
    { numRuns: 150 },
  )
})

test('$0.02 and nine runs without a cost: the sum comes with the nine', () => {
  const priced = codex({ costUsd: 0.02, costKind: 'estimated' })
  const [item] = read([priced, ...Array.from({ length: 9 }, () => codex())])
  expect(item).toEqual({
    agentId: 'builder',
    runtime: 'codex',
    knownUsd: 0.02,
    unknownRuns: 9,
    openRuns: 0,
    basis: 'estimated',
  })
})

test('an agent without runs spent nothing, and that is known; an unreadable Hermes agent is unknown', () => {
  expect(read([])).toEqual([])
  expect(mergeSpend({ lead: null }, [], ['builder', 'lead'])).toEqual({
    builder: { knownUsd: 0, unknownRuns: 0, openRuns: 0, basis: 'reported' },
    lead: { knownUsd: 0, unknownRuns: 1, openRuns: 0, basis: 'unknown' },
  })
})

test('an agent that went from Codex to Score keeps the spend of both, under its newest engine', () => {
  const score = { runtime: 'score', costKind: 'reported', startedAt: from + 9000 } as const
  expect(read([codex({ ...score, costUsd: 0.5 }), codex()])).toEqual([
    {
      agentId: 'builder',
      runtime: 'score',
      knownUsd: 0.5,
      unknownRuns: 1,
      openRuns: 0,
      basis: 'reported',
    },
  ])
})

test('an open run counts with its amount, never as unknown, and without one it is counted as open', () => {
  for (const status of ['queued', 'running', 'waiting_for_approval'] as const)
    expect(read([codex({ status })])[0]).toMatchObject({
      knownUsd: 0,
      unknownRuns: 0,
      openRuns: 1,
      basis: 'unknown',
    })
  expect(
    read([codex({ status: 'running', costUsd: 0.25, costKind: 'reported' }), codex()])[0],
  ).toMatchObject({ knownUsd: 0.25, unknownRuns: 1, openRuns: 0, basis: 'reported' })
})

test('an id with Hermes runs and no Hermes figure is unknown; with a figure, or without runs, it is known', () => {
  const hermesRuns = new Map([['builder', 3]])
  const spend = (hermes: Record<string, number | null>, own: Run[]) =>
    mergeSpend(hermes, read(own), ['builder', 'lead'], {
      hermesRuns,
      runtimes: new Map([['builder', 'codex']]),
    })
  expect(spend({}, [])).toEqual({
    builder: { runtime: 'codex', knownUsd: 0, unknownRuns: 3, openRuns: 0, basis: 'unknown' },
    lead: { knownUsd: 0, unknownRuns: 0, openRuns: 0, basis: 'reported' },
  })
  expect(spend({}, [codex({ costUsd: 0.5, costKind: 'reported' })])['builder']).toMatchObject({
    knownUsd: 0.5,
    unknownRuns: 3,
  })
  expect(spend({ builder: 0.25 }, [])['builder']).toMatchObject({ knownUsd: 0.25, unknownRuns: 0 })
})

test('a run belongs to the window it started in, both edges included, wherever it ended', () => {
  const at = (startedAt: number, endedAt: number) =>
    read([codex({ costUsd: 1, costKind: 'reported', startedAt, endedAt })]).length
  expect(at(from - 1000, from)).toBe(0)
  expect(at(from - 1, from + 1000)).toBe(0)
  expect(at(from, from + 1000)).toBe(1)
  expect(at(to - 1000, to)).toBe(1)
  expect(at(to, to + 1000)).toBe(1)
  expect(at(to + 1, to + 1000)).toBe(0)
})

test('$0 is shown only where a source said so', () => {
  const own = (runs: Run[], hermes: number | null) =>
    mergeSpend({ builder: hermes }, read(runs), [])['builder']
  expect(own([codex()], 0)).toMatchObject({ unknownRuns: 1, basis: 'unknown' })
  expect(own([codex({ status: 'running' })], null)).toMatchObject({ basis: 'unknown' })
  const free = codex({ costUsd: 0, costKind: 'reported' })
  expect(own([free, codex()], 0)).toMatchObject({ unknownRuns: 1, basis: 'reported' })
})

test('the days of the trend add up to the spend of their runs, missing ones included (GATE-1a)', () => {
  const now = Date.parse('2026-03-12T10:00:00.000Z')
  const days = { min: now - 5 * 86_400_000, max: now }
  const spread: fc.Arbitrary<Run> = fc.record({ ...runModel, startedAt: fc.integer(days) })
  const sum = (values: (number | null | undefined)[]) =>
    values.reduce<number>((total, value) => total + (value ?? 0), 0)
  fc.assert(
    fc.property(
      fc.array(spread, { maxLength: 25 }),
      fc.constantFrom('UTC', 'America/New_York', 'Asia/Singapore'),
      (runs, tz) => {
        store(runs)
        const window = trendWindow(now, tz)
        const whole = runSpendInWindow(db.sqlite, window.from, window.to)
        const trend = computeTrend({
          ...{ now, tz, runs: [], costs: {}, agentIds: [], sqlite: db.sqlite },
          ownSpend: (start, end) => runSpendInWindow(db.sqlite, start, end),
        })
        const dollars = sum(trend.map((day) => day.spendUsd))
        expect(dollars).toBeCloseTo(sum(whole.map((row) => row.knownUsd)), 4)
        const unknown = sum(trend.map((day) => day.spendUnknownRuns))
        expect(unknown).toBe(sum(whole.map((row) => row.unknownRuns)))
        const open = sum(trend.map((day) => day.spendOpenRuns))
        expect(open).toBe(sum(whole.map((row) => row.openRuns)))
        const estimated = trend.some((day) => day.spendEstimated)
        expect(estimated).toBe(whole.some((row) => row.basis === 'estimated'))
      },
    ),
  )
})
