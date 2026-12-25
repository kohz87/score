import fc from 'fast-check'
import { expect, test } from 'vitest'
import type { ModelOption } from '@score/contract'
import { filterModels, MAX_MODEL_OPTIONS } from '../../src/hermes/model-options.ts'

// audit5-e 49c177f5: "Show all" when the chosen list is capped needs the cap to be a parameter; the filter keeps its order.

const option = fc.record({
  provider: fc.stringMatching(/^[a-z]{1,6}$/),
  providerLabel: fc.stringMatching(/^[A-Za-z]{1,8}$/),
  model: fc.stringMatching(/^[a-z0-9-]{1,12}$/),
  available: fc.boolean(),
  reason: fc.constant(null),
  free: fc.boolean(),
  price: fc.constant(null),
}) as fc.Arbitrary<ModelOption>

test('the result is the first `limit` matches, available models first, and never more than asked', () => {
  fc.assert(
    fc.property(
      fc.array(option, { maxLength: 80 }),
      fc.integer({ min: 0, max: 100 }),
      (items, limit) => {
        const all = filterModels(items, undefined, undefined, 1000)
        const cut = filterModels(items, undefined, undefined, limit)
        expect(cut).toHaveLength(Math.min(limit, items.length))
        expect(cut).toEqual(all.slice(0, limit))
        const firstUnavailable = all.findIndex((item) => !item.available)
        if (firstUnavailable >= 0)
          expect(all.slice(firstUnavailable).every((item) => !item.available)).toBe(true)
      },
    ),
    { numRuns: 60 },
  )
})

test('without a limit the cap is the default maximum, and a larger limit lifts it', () => {
  const items = Array.from({ length: MAX_MODEL_OPTIONS + 30 }, (_, i) => ({
    provider: 'p',
    providerLabel: 'P',
    model: `m${String(i).padStart(4, '0')}`,
    available: true,
    reason: null,
    free: false,
    price: null,
  })) as ModelOption[]
  expect(filterModels(items)).toHaveLength(MAX_MODEL_OPTIONS)
  expect(filterModels(items, undefined, undefined, MAX_MODEL_OPTIONS + 30)).toHaveLength(
    MAX_MODEL_OPTIONS + 30,
  )
})
