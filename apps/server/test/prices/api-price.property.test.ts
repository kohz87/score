import { PastProgramSchema } from '@score/contract'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import {
  addPrices,
  atApiPrice,
  createApiPriceOf,
  NO_PRICE,
} from '../../src/domain/prices/api-price.ts'
import { priceNames } from '../../src/engines/price-names.ts'
import { createPriceStore } from '../../src/domain/prices/store.ts'
import '../helpers/fast-check-seed.ts'
import { addProvider, database, iso, NOW, row } from './prices-helpers.ts'

// RT.U1-36: tokens times the API price of the model, a gauge.

const usd = fc.integer({ min: 0, max: 5000 }).map((cents) => cents / 100)
const rates = fc.record({
  ...{ inputUsd: usd, outputUsd: usd },
  ...{ cacheReadUsd: fc.option(usd), cacheWriteUsd: fc.option(usd) },
})
const split = fc
  .record({
    input: fc.nat(1e7),
    output: fc.nat(1e6),
    a: fc.double({ min: 0, max: 1, noNaN: true }),
  })
  .chain((said) =>
    fc.double({ min: 0, max: 1, noNaN: true }).map((b) => {
      const cached = Math.floor(said.input * said.a)
      const cacheWrite = Math.floor((said.input - cached) * b)
      return { input: said.input, output: said.output, cached, cacheWrite }
    }),
  )

test('U36-h: "at most" is never less than what any cached share would cost', () => {
  fc.assert(
    fc.property(split, rates, (use, price) => {
      const most = atApiPrice({ ...use, cached: null, cacheWrite: null }, price)
      const exact = atApiPrice(use, price)
      expect(most.usd!).toBeGreaterThanOrEqual(exact.usd! - 1e-9)
      expect(most.atMost).toBe(use.input > 0)
      expect(exact.atMost).toBe(use.cached > 0 && price.cacheReadUsd === null)
    }),
  )
})

test('U36-b: what has no price adds nothing, and only things without a price stay without one', () => {
  const price = fc.record({ usd: fc.option(usd), atMost: fc.boolean() })
  fc.assert(
    fc.property(fc.array(price), (all) => {
      const known = all.filter((one) => one.usd !== null)
      const total = addPrices(all)
      expect(total.usd === null).toBe(known.length === 0)
      if (known.length)
        expect(total.usd).toBeCloseTo(
          known.reduce((sum, one) => sum + one.usd!, 0),
          6,
        )
      expect(total.atMost).toBe(known.some((one) => one.atMost))
    }),
  )
  expect(atApiPrice({ input: 1, cached: 0, cacheWrite: 0, output: 1 }, null)).toEqual(NO_PRICE)
})

test('a model by the names it has: the vendor’s list first, then a price a person typed', () => {
  const db = database()
  const store = createPriceStore(db)
  const listed = [
    row({ provider: 'anthropic', model: 'claude-opus-5-5', inputUsd: 5 }),
    row({ provider: 'google', model: 'gemini-4-argon', inputUsd: 2 }),
    row({ provider: 'openai', model: 'both', inputUsd: 1 }),
  ]
  const rows = listed.map((one) => ({ ...one, held: false }))
  store.saveList('models.dev', 'one', { ok: true, rows }, iso(NOW))
  addProvider(db, 'mine', 'person')
  const typed = { outputUsd: 0, cacheReadUsd: null, cacheWriteUsd: null }
  store.savePersonPrice('mine', { model: 'both', inputUsd: 9, ...typed }, iso(NOW))
  store.savePersonPrice('mine', { model: 'own', inputUsd: 7, ...typed }, iso(NOW))
  const priceOf = createApiPriceOf(db)
  const million = { input: 1_000_000, cached: 0, cacheWrite: 0, output: 0 }
  expect(priceOf(million, 'claude-code', 'claude-opus-5-5-20261101').usd).toBe(5)
  expect(priceOf(million, 'claude-code', 'claude-opus-5-5[1m]').usd).toBe(5)
  // Runs of a past program keep their price: it named the effort with the model, and had models of other vendors.
  for (const past of PastProgramSchema.options) {
    expect(priceOf(million, past, 'gemini-4-argon-high').usd).toBe(2)
    expect(priceOf(million, past, 'claude-opus-5-5').usd).toBe(5)
  }
  expect(priceOf(million, 'codex', 'both').usd).toBe(1)
  expect(priceOf(million, 'codex', 'own').usd).toBe(7)
  // Another vendor's model of that name, a model nobody prices, and no model at all.
  expect(priceOf(million, 'codex', 'claude-opus-5-5')).toEqual(NO_PRICE)
  expect(priceOf(million, 'codex', 'made-up-9')).toEqual(NO_PRICE)
  expect(priceOf(million, 'codex', null)).toEqual(NO_PRICE)
  // Codex's own names end like an effort: nothing is cut off there.
  expect(priceNames('codex', 'made-up-high')).toEqual(['made-up-high'])
})
