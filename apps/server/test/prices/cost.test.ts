import fc from 'fast-check'
import { expect, test } from 'vitest'
import type { PriceRow } from '../../src/domain/prices/parse.ts'
import { costOfCall, createPriceCall } from '../../src/domain/prices/cost.ts'
import { createPriceStore } from '../../src/domain/prices/store.ts'
import type { Usage } from '../../src/runtimes/score/types.ts'
import {
  addProvider,
  database,
  iso,
  microPrice,
  NOW,
  nullable,
  row,
  usage,
} from './prices-helpers.ts'

const UNKNOWN = { kind: 'unknown' }
const PRICINGS = ['list', 'person', 'free', 'none'] as const

test('every case follows the table of design 6.1 (13 #19 for one call, R2-6a)', () => {
  const tokens: [string, Partial<Usage> | null][] = [
    ['none', null],
    ['zero', {}],
    ['input', { input: 1000 }],
    ['cached', { input: 1000, cachedInput: 1000 }],
    ['written', { input: 1000, cacheWrite: 1000 }],
    ['output', { output: 1000 }],
    ['reasoning', { output: 1000, reasoning: 1000 }],
    ['all', { input: 1000, cachedInput: 300, cacheWrite: 200, output: 1000, reasoning: 400 }],
  ]
  // By hand, at 2 / 8 / 0.2 / 2.5 USD per million.
  const usd: Record<string, number> = {
    zero: 0,
    input: 0.002,
    cached: 0.0002,
    written: 0.0025,
    output: 0.008,
    reasoning: 0.008,
    all: 0.001 + 0.00006 + 0.0005 + 0.008,
  }
  const prices: [string, PriceRow | null][] = [
    ['none', null],
    ['full', row()],
    ['no read price', row({ cacheReadUsd: null })],
    ['no write price', row({ cacheWriteUsd: null })],
    ['no cache prices', row({ cacheReadUsd: null, cacheWriteUsd: null })],
    ['tier below', row({ tierAboveTokens: 999 })],
    ['tier at', row({ tierAboveTokens: 1000 })],
  ]
  let cases = 0
  for (const reportedUsd of [null, 0, 0.5])
    for (const pricing of PRICINGS)
      for (const [priceName, price] of prices)
        for (const [name, counts] of tokens) {
          cases++
          const got = costOfCall({
            usage: counts && usage({ ...counts, reportedUsd }),
            pricing,
            price: price && { row: price, version: 7 },
          })
          const label = `${reportedUsd} ${pricing} ${priceName} ${name}`
          const input = counts?.input ?? 0
          const noPriceFor =
            ((name === 'cached' || name === 'all') && price?.cacheReadUsd === null) ||
            ((name === 'written' || name === 'all') && price?.cacheWriteUsd === null)
          if (counts && reportedUsd !== null)
            expect(got, label).toEqual({ kind: 'reported', usd: reportedUsd, priceVersion: null })
          else if (pricing === 'free')
            expect(got, label).toEqual({ kind: 'estimated', usd: 0, priceVersion: null })
          else if (!counts || !price || pricing === 'none') expect(got, label).toEqual(UNKNOWN)
          else if (priceName === 'tier below' && input > 999) expect(got, label).toEqual(UNKNOWN)
          else if (noPriceFor) expect(got, label).toEqual(UNKNOWN)
          else {
            expect(got, label).toMatchObject({ kind: 'estimated', priceVersion: 7 })
            expect((got as { usd: number }).usd, label).toBeCloseTo(usd[name]!, 12)
          }
        }
  expect(cases).toBe(3 * 4 * 7 * 8)
})

test('numbers that make no sense are unknown, never $0 and never NaN', () => {
  const price = { row: row(), version: 1 }
  for (const bad of [
    { input: 10, cachedInput: 6, cacheWrite: 5 },
    { input: -1 },
    { output: NaN },
    { output: Infinity },
    { input: 1.5 },
    { cachedInput: NaN },
  ])
    expect(costOfCall({ usage: usage(bad), pricing: 'list', price })).toEqual(UNKNOWN)
  for (const reportedUsd of [-1, NaN, Infinity])
    expect(costOfCall({ usage: usage({ reportedUsd }), pricing: 'none', price })).toEqual(UNKNOWN)
})

const count = fc.integer({ min: 0, max: 2_000_000_000 })
const usages = fc
  .record({ plain: count, cachedInput: count, cacheWrite: count, output: count })
  .map(({ plain, ...rest }) =>
    usage({ ...rest, input: plain + rest.cachedInput + rest.cacheWrite }),
  )
const rows = fc
  .record({
    inputUsd: microPrice,
    outputUsd: microPrice,
    cacheReadUsd: nullable(microPrice),
    cacheWriteUsd: nullable(microPrice),
    tierAboveTokens: nullable(fc.integer({ min: 1, max: 6_000_000_000 })),
  })
  .map(row)

test('a known cost agrees with integer arithmetic, and more tokens never cost less (property)', () => {
  const micro = (usd: number | null) => BigInt(Math.round((usd ?? 0) * 1_000_000))
  fc.assert(
    fc.property(
      usages,
      rows,
      fc.constantFrom('input', 'cachedInput', 'cacheWrite', 'output'),
      count,
      (used, price, kind, more) => {
        const cost = (u: Usage) =>
          costOfCall({ usage: u, pricing: 'list', price: { row: price, version: 1 } })
        const got = cost(used)
        if (got.kind === 'unknown') return
        const { input, cachedInput, cacheWrite, output } = used
        // USD per million, in micro-dollars, times tokens: 10^12 of these are a dollar.
        const exact =
          BigInt(input - cachedInput - cacheWrite) * micro(price.inputUsd) +
          BigInt(cachedInput) * micro(price.cacheReadUsd) +
          BigInt(cacheWrite) * micro(price.cacheWriteUsd) +
          BigInt(output) * micro(price.outputUsd)
        const usd = Number(exact) / 1e12
        expect(Math.abs(got.usd - usd)).toBeLessThanOrEqual(usd * 1e-9)
        expect(got.usd).toBeGreaterThanOrEqual(0)
        const larger = { ...used, [kind]: used[kind] + more }
        if (kind === 'cachedInput' || kind === 'cacheWrite') larger.input += more
        const next = cost(larger)
        if (next.kind !== 'unknown') expect(next.usd).toBeGreaterThanOrEqual(got.usd)
      },
    ),
    { numRuns: 300 },
  )
})

test('createPriceCall: whose price counts for which provider', () => {
  const db = database()
  const store = createPriceStore(db)
  const listed = { ...row(), held: false }
  store.saveList('models.dev', 'a', { ok: true, rows: [listed] }, iso(NOW))
  const own = { model: 'made-up-large', inputUsd: 5, outputUsd: 5 }
  const body = { ...own, cacheReadUsd: null, cacheWriteUsd: null }
  addProvider(db, 'list', 'list')
  addProvider(db, 'list-own', 'list')
  addProvider(db, 'typed', 'list', { origin: 'https://models.example' })
  addProvider(db, 'person', 'person')
  addProvider(db, 'person-own', 'person')
  addProvider(db, 'none', 'none')
  addProvider(db, 'free', 'free')
  addProvider(db, 'gone', 'list', { removed: true })
  for (const id of ['list-own', 'person-own', 'none']) store.savePersonPrice(id, body, iso(NOW))
  const price = createPriceCall(db)
  const costs = (used: Usage | null) => (providerId: string) =>
    price({ providerId, model: 'made-up-large', usage: used })
  const million = costs(usage({ input: 1_000_000 }))
  const estimated = (usd: number, priceVersion: number | null) => ({
    kind: 'estimated',
    usd,
    priceVersion,
  })
  expect(million('list')).toEqual(estimated(2, 1))
  expect(million('gone')).toEqual(estimated(2, 1))
  expect(million('list-own')).toEqual(estimated(5, 2))
  expect(million('person-own')).toEqual(estimated(5, 3))
  expect(million('free')).toEqual(estimated(0, null))
  // A list price never stands in for one the person didn't enter, nor for an address the person typed.
  for (const id of ['typed', 'person', 'none', 'unheard-of']) expect(million(id)).toEqual(UNKNOWN)
  expect(costs(null)('list')).toEqual(UNKNOWN)
  // The engine asks inside its own transaction.
  expect(db.tx(() => million('list'))).toEqual(estimated(2, 1))
})
