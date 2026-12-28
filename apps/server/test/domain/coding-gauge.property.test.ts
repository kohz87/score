import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  CodingAgentsReportSchema,
  isPastProgram,
  PastProgramSchema,
  type CodingRuntime,
} from '@score/contract'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import type { ScoreDb } from '../../src/db/index.ts'
import { codingDayPrice, codingGauge } from '../../src/domain/coding-gauge.ts'
import type { TokenCount } from '../../src/domain/coding-count.ts'
import { keepCodingTokens } from '../../src/domain/coding-tokens.ts'
import { byModelOf } from '../../src/domain/model-spend.ts'
import { createApiPriceOf } from '../../src/domain/prices/api-price.ts'
import { createPriceStore } from '../../src/domain/prices/store.ts'
import { computeTrend } from '../../src/domain/reports-trend.ts'
import '../helpers/fast-check-seed.ts'
import { migrated } from '../engines/engines-helpers.ts'
import { row } from '../prices/prices-helpers.ts'

// RT.U1-36: what coding agents used, at API prices. The parts add up to the whole, and what was billed is never in them.

const NOON = Date.parse('2026-12-20T12:00:00.000Z')
const DAY = 24 * 60 * 60_000
const iso = (ms: number) => new Date(ms).toISOString()

const MODELS = ['claude-opus-5-5', 'gpt-5.5-codex', 'made-up', '']
function priced(): ScoreDb {
  const db = migrated()
  const rows = [
    row({
      provider: 'anthropic',
      model: MODELS[0]!,
      inputUsd: 5,
      outputUsd: 25,
      cacheReadUsd: 0.5,
    }),
    row({
      provider: 'openai',
      model: MODELS[1]!,
      inputUsd: 1.25,
      outputUsd: 10,
      cacheReadUsd: null,
    }),
  ]
  const kept = rows.map((one) => ({ ...one, held: false }))
  createPriceStore(db).saveList('models.dev', 'one', { ok: true, rows: kept }, iso(NOON))
  return db
}

const tokens = fc.nat(3_000_000)
const count = fc
  .record({ model: fc.constantFrom(...MODELS), input: tokens, output: tokens })
  .chain((said) =>
    fc.oneof(
      fc.constant({ ...said, cached: null, cacheWrite: null }),
      fc.record({ cached: tokens, cacheWrite: tokens }).map((cache) => ({ ...said, ...cache })),
    ),
  )
type Run = {
  agent: string
  runtime: CodingRuntime
  day: number
  open: boolean
  cost: number | null
}
const run = fc.record({
  agent: fc.constantFrom('coder', 'fixer'),
  runtime: fc.constantFrom<CodingRuntime>('claude-code', 'codex', ...PastProgramSchema.options),
  day: fc.nat(3),
  open: fc.boolean(),
  // Money some limit counts: never seen here.
  cost: fc.option(fc.integer({ min: 1, max: 900 })),
  counts: fc.uniqueArray(count, { maxLength: 3, selector: ({ model }) => model }),
})

function store(db: ScoreDb, id: string, one: Run) {
  const at = iso(NOON - one.day * DAY)
  db.sqlite
    .prepare(
      `INSERT INTO runs (id, profile, origin, status, started_at, updated_at, runtime, cost_usd, cost_kind)
       VALUES (?, ?, 'score', ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      ...[id, one.agent, one.open ? 'running' : 'completed', at, at, one.runtime, one.cost],
      one.cost === null ? 'unknown' : 'estimated',
    )
}
const named = (counts: { model: string }[]) =>
  counts.map((one) => ({ ...one, model: one.model || null }) as TokenCount)
const sum = (values: readonly (number | null | undefined)[]) =>
  values.reduce<number>((total, value) => total + (value ?? 0), 0)

test('U36-a, U36-b: rows, models and days add up to the total; no price is no amount; cached is never more than input', () => {
  const db = priced()
  const priceOf = createApiPriceOf(db)
  fc.assert(
    fc.property(fc.array(run, { maxLength: 8 }), (runs) => {
      db.sqlite.exec('DELETE FROM runs')
      runs.forEach((one, at) => {
        store(db, `r${at}`, one)
        keepCodingTokens(db.sqlite, `r${at}`, { costUsd: null, counts: named(one.counts) })
      })
      const gauge = codingGauge(db.sqlite, { from: NOON - 10 * DAY, to: NOON }, priceOf)
      if (runs.length === 0) {
        expect(gauge).toBeNull()
        return
      }
      const report = CodingAgentsReportSchema.parse(gauge!.report)
      const close = (of: number) => expect(of).toBeCloseTo(report.usd ?? 0, 4)
      close(sum(report.rows.map(({ usd }) => usd)))
      close(sum(gauge!.byModel.map(({ price }) => price.usd)))
      const trend = computeTrend({
        ...{ now: NOON, tz: 'UTC', runs: [] },
        codingPrice: (from, to) => codingDayPrice(db.sqlite, { from, to }, priceOf),
      })
      close(sum(trend.map(({ codingUsd }) => codingUsd)))
      // Beside the spend, never in it.
      expect(trend.every(({ spendUsd }) => spendUsd === null || spendUsd === 0)).toBe(true)
      expect(sum(report.rows.map((each) => each.runs))).toBe(runs.length)
      for (const each of report.rows)
        expect(each.tokensCached ?? 0).toBeLessThanOrEqual(each.tokensIn)

      const has = runs.flatMap((one) =>
        one.counts.filter(
          ({ model }) =>
            (one.runtime !== 'codex' && model === MODELS[0]) ||
            (one.runtime === 'codex' && model === MODELS[1]) ||
            (isPastProgram(one.runtime) && model === MODELS[1]),
        ),
      )
      expect(report.usd === null).toBe(has.length === 0)
      const all = runs.flatMap(({ counts }) => counts)
      expect(sum((report.noPrice ?? []).map((each) => each.runs))).toBe(all.length - has.length)
      expect(sum(report.rows.map(({ tokensOut }) => tokensOut))).toBe(
        sum(all.map(({ output }) => output)),
      )
      expect(sum(report.rows.map(({ noTokenRuns }) => noTokenRuns))).toBe(
        runs.filter(({ counts, open }) => counts.length === 0 && !open).length,
      )
    }),
    { numRuns: 150 },
  )
})

test('U36-c: a model that was billed and used has two rows, and the billed rows alone make the billed total', () => {
  const amount = fc.integer({ min: 0, max: 5000 }).map((cents) => cents / 100)
  const model = fc.constantFrom('a', 'b', 'c')
  fc.assert(
    fc.property(
      fc.uniqueArray(fc.record({ model, usd: amount }), { selector: (one) => one.model }),
      fc.uniqueArray(fc.record({ model, usd: amount }), { selector: (one) => one.model }),
      amount,
      (billed, used, rest) => {
        const total = sum(billed.map(({ usd }) => usd)) + (billed.length ? rest : 0)
        const rows =
          byModelOf(
            billed.map((one) => ({ ...one, estimated: false })),
            total,
            used.map(({ model: name, usd }) => ({ model: name, price: { usd, atMost: false } })),
          ) ?? []
        const [gauge, money] = [
          rows.filter((one) => one.atApiPrices),
          rows.filter((one) => !one.atApiPrices),
        ]
        expect(gauge.map((one) => one.model).sort()).toEqual(used.map((one) => one.model).sort())
        expect(sum(gauge.map(({ spendUsd }) => spendUsd))).toBeCloseTo(
          sum(used.map(({ usd }) => usd)),
          5,
        )
        // Below a cent the rest isn't said.
        expect(Math.abs(sum(money.map(({ spendUsd }) => spendUsd)) - total)).toBeLessThan(0.011)
      },
    ),
  )
})

test('U36-d: only Reports and an agent’s list of runs can read these amounts, so no spending limit counts them', () => {
  const src = fileURLToPath(new URL('../../src/', import.meta.url))
  const files = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((name) =>
    name.endsWith('.ts'),
  )
  const naming = (words: RegExp) =>
    files.filter((name) => words.test(readFileSync(join(src, name), 'utf8'))).sort()
  expect(naming(/\b(?:FROM|JOIN|INTO|UPDATE) coding_tokens\b/)).toEqual(['domain/coding-tokens.ts'])
  expect(naming(/\bcodingUse(?:InWindow|OfRuns)\(/)).toEqual([
    ...['domain/coding-gauge.ts', 'domain/coding-tokens.ts'],
    ...['domain/goals/work/goal-use.ts', 'http/agent-history.ts'],
  ])
  // Of a goal it is only shown (decision 241): what works on it can't read it.
  expect(naming(/goalUse\(/)).toEqual(['domain/goals/work/goal-use.ts', 'domain/goals/work/work-view.ts']) // prettier-ignore
  expect(naming(/\b(?:codingGauge|codingDayPrice)\(/)).toEqual([
    ...['domain/coding-gauge.ts', 'http/report-loader.ts'],
  ])
  // Nor does the database pass them on.
  const db = migrated()
  const told = db.sqlite
    .prepare(
      "SELECT name FROM sqlite_schema WHERE type IN ('trigger', 'view') AND sql LIKE '%coding_tokens%'",
    )
    .all()
  expect(told).toEqual([])
})
