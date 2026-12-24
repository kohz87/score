import fc from 'fast-check'
import { expect, test } from 'vitest'
import type { ScoreDb } from '../../src/db/index.ts'
import { fitting } from '../../src/domain/coding-count.ts'
import { codingUseOfRuns, keepCodingTokens } from '../../src/domain/coding-tokens.ts'
import '../helpers/fast-check-seed.ts'
import { migrated } from '../engines/engines-helpers.ts'

// RT.U1-36: the tokens kept of each run of a coding agent.

const iso = (n: number) =>
  new Date(Date.parse('2026-12-20T00:00:00.000Z') + n * 60_000).toISOString()
const insertRun = (db: ScoreDb, id: string, n: number, session = 's') =>
  db.sqlite
    .prepare(
      `INSERT INTO runs (id, profile, origin, status, model, started_at, updated_at, runtime, session_id)
       VALUES (?, 'coder', 'score', 'completed', 'm', ?, ?, 'codex', ?)`,
    )
    .run(id, iso(n), iso(n), session)
const kept = (db: ScoreDb, ids: string[]) => {
  const all = codingUseOfRuns(db.sqlite, ids)
  return ids.map((id) => all.get(id)?.use[0])
}
const turn = fc.record({
  input: fc.integer({ min: 1, max: 9999 }),
  cached: fc.nat(9999),
  output: fc.nat(999),
})
const turns = fc.array(
  turn.map((one) => ({ ...one, cached: Math.min(one.cached, one.input) })),
  { minLength: 1, maxLength: 8 },
)

test('U36-e: whatever a program says, the cached and the written share are never more than the input', () => {
  const any = fc.oneof(fc.double(), fc.integer(), fc.constantFrom(NaN, Infinity, -1, 1e300))
  const maybe = fc.option(any)
  fc.assert(
    fc.property(any, maybe, maybe, any, (input, cached, cacheWrite, output) => {
      const fits = fitting({ model: 'm', input, cached, cacheWrite, output })
      expect((fits.cached ?? 0) + (fits.cacheWrite ?? 0)).toBeLessThanOrEqual(fits.input)
      expect(fits.cached === null).toBe(cached === null)
      expect(fits.cacheWrite === null).toBe(fits.cached === null)
      for (const value of [fits.input, fits.cached ?? 0, fits.cacheWrite ?? 0, fits.output])
        expect(Number.isSafeInteger(value) && value >= 0).toBe(true)
    }),
  )
})

test('Codex says the total of its session each time, and its turns add up to the last total', () => {
  const db = migrated()
  fc.assert(
    fc.property(turns, (each) => {
      db.sqlite.exec('DELETE FROM runs')
      const total = { input: 0, cached: 0, output: 0 }
      each.forEach((one, n) => {
        total.input += one.input
        total.cached += one.cached
        total.output += one.output
        insertRun(db, `r${n}`, n)
        keepCodingTokens(db.sqlite, `r${n}`, {
          ...{ costUsd: null, ofSession: true },
          counts: [{ model: null, ...total, cacheWrite: 0 }],
        })
      })
      // Each turn has its own tokens, so all of them together are the total.
      expect(
        kept(
          db,
          each.map((_, n) => `r${n}`),
        ),
      ).toEqual(each.map((one) => ({ model: 'm', ...one, cacheWrite: 0 })))
    }),
    { numRuns: 60 },
  )
})

test('a session that began again, or another one, is no turn of the one before; an old run without a cached share leaves it unknown', () => {
  const db = migrated()
  const say = (id: string, n: number, input: number, cached: number | null, session?: string) => {
    insertRun(db, id, n, session)
    const cacheWrite = cached === null ? null : 0
    keepCodingTokens(db.sqlite, id, {
      ...{ costUsd: null, ofSession: true },
      counts: [{ model: null, input, cached, cacheWrite, output: 10 }],
    })
  }
  say('a', 1, 100, 80)
  say('b', 2, 40, 30)
  say('other', 3, 500, 0, 'other')
  expect(kept(db, ['a', 'b', 'other']).map((one) => [one!.input, one!.cached])).toEqual([
    ...[
      [100, 80],
      [40, 30],
      [500, 0],
    ],
  ])
  say('c', 4, 90, null)
  say('d', 5, 150, 60)
  expect(kept(db, ['c', 'd']).map((one) => [one!.input, one!.cached])).toEqual([
    ...[
      [50, null],
      [60, null],
    ],
  ])
})
