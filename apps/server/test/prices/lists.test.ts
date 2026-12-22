import fc from 'fast-check'
import { expect, test } from 'vitest'
import { acceptPrices } from '../../src/domain/prices/accept.ts'
import { parsePriceList, UNREADABLE_LIST } from '../../src/domain/prices/parse.ts'
import { listText, microPrice, nullable, row } from './prices-helpers.ts'

const REFUSED = { ok: false, reason: UNREADABLE_LIST }
const many = (n: number) => Array.from({ length: n }, (_, i) => row({ model: `m${i}` }))
const withModels = (models: Record<string, unknown>, good = 100) =>
  listText(many(good), { other: { models } })

test('a list comes back as its rows', () => {
  const rows = [
    row(),
    row({ model: 'long', tierAboveTokens: 200_000, cacheWriteUsd: null }),
    row({ provider: 'google', cacheReadUsd: null, contextTokens: null, inputUsd: 0 }),
  ]
  expect(parsePriceList(listText(rows))).toEqual({ ok: true, rows, skipped: 0 })
})

test('a price for longer requests becomes the lowest limit; one that names no limit drops the model', () => {
  const cost = { input: 1, output: 2 }
  const parsed = parsePriceList(
    withModels({
      a: { cost: { ...cost, context_over_200k: { input: 2 } } },
      b: { cost: { ...cost, context_over_200k: { input: 2 }, context_over_128000: {} } },
      c: { cost: { ...cost, context_over_200k: null, tiers: [] } },
      d: { cost: { ...cost, context_over_some: { input: 2 } } },
      e: { cost: { ...cost, tiers: [{ input: 2 }] } },
    }),
  )
  if (!parsed.ok) throw new Error(parsed.reason)
  const tiers = parsed.rows
    .filter(({ provider }) => provider === 'other')
    .map(({ model, tierAboveTokens }) => [model, tierAboveTokens])
  expect(tiers).toEqual([
    ['a', 200_000],
    ['b', 128_000],
    ['c', null],
  ])
  expect(parsed.skipped).toBe(2)
})

test('a model with a price of its own for reasoning is left out, and never refuses the list', () => {
  const cost = { input: 1, output: 2 }
  const own = (reasoning: unknown) => ({ cost: { ...cost, reasoning } })
  // More than 5% of the list, which would refuse it if they counted as bad.
  const parsed = parsePriceList(
    withModels({ same: own(2), none: own(null), more: own(3), free: own(0), odd: own('2') }, 10),
  )
  if (!parsed.ok) throw new Error(parsed.reason)
  const taken = parsed.rows.filter(({ provider }) => provider === 'other')
  expect(taken.map(({ model }) => model)).toEqual(['same', 'none'])
  expect(parsed.skipped).toBe(3)
})

test('a bad price drops its model; more than 5% of them refuse the list, missing costs never do', () => {
  const bad: unknown[] = [-1, '2', null, 100_001, {}, [1], true]
  for (const value of bad)
    for (const field of ['input', 'output', 'cache_read', 'cache_write']) {
      if (value === null && field.startsWith('cache')) continue
      const cost = { input: 1, output: 1, [field]: value }
      expect(
        parsePriceList(withModels({ x: { cost } })),
        `${field} ${String(value)}`,
      ).toMatchObject({ ok: true, skipped: 1, rows: { length: 100 } })
    }
  // 1e999 is Infinity once parsed.
  expect(
    parsePriceList(
      withModels({ x: 1 }).replace('"x":1', '"x":{"cost":{"input":1e999,"output":1}}'),
    ),
  ).toMatchObject({ skipped: 1 })
  expect(
    parsePriceList(withModels({ 'half \ud800': { cost: { input: 1, output: 1 } } })),
  ).toMatchObject({ skipped: 1 })

  const broken = (n: number) =>
    Object.fromEntries(many(n).map(({ model }) => [model, { cost: { input: -1, output: 1 } }]))
  expect(parsePriceList(withModels(broken(5), 95))).toMatchObject({ ok: true, skipped: 5 })
  expect(parsePriceList(withModels(broken(6), 94))).toEqual(REFUSED)
  const costless = Object.fromEntries(many(300).map(({ model }) => [model, { name: model }]))
  expect(parsePriceList(withModels(costless, 10))).toMatchObject({ ok: true, skipped: 300 })
})

test('anything that is no list is refused and never throws (property)', () => {
  const text = listText(many(20))
  for (const other of ['', '<!doctype html><p>Sign in</p>', '{}', '[]', 'null', '{"error":"no"}'])
    expect(parsePriceList(other), other).toEqual(REFUSED)
  fc.assert(
    fc.property(fc.integer({ min: 0, max: text.length - 1 }), (end) => {
      expect(parsePriceList(text.slice(0, end))).toEqual(REFUSED)
    }),
    { numRuns: 100 },
  )
  const entry = fc.record({ cost: fc.anything(), limit: fc.anything() }, { requiredKeys: [] })
  const list = fc.dictionary(fc.string(), fc.record({ models: fc.dictionary(fc.string(), entry) }))
  fc.assert(
    fc.property(
      fc.oneof(
        fc.json(),
        list.map((value) => JSON.stringify(value) ?? ''),
      ),
      (json) => {
        const parsed = parsePriceList(json)
        if (!parsed.ok) return void expect(parsed).toEqual(REFUSED)
        for (const { inputUsd, outputUsd } of parsed.rows)
          for (const usd of [inputUsd, outputUsd]) expect(usd >= 0 && usd <= 100_000).toBe(true)
      },
    ),
    { numRuns: 300 },
  )
})

const prices = fc.record({
  inputUsd: microPrice,
  outputUsd: microPrice,
  cacheReadUsd: nullable(microPrice),
  cacheWriteUsd: nullable(microPrice),
})
const FIELDS = ['inputUsd', 'outputUsd', 'cacheReadUsd', 'cacheWriteUsd'] as const

test('a price that moved more than 10 times is held, everything else is taken (property)', () => {
  // The rule once more, in whole micro-dollars.
  const odd = (old: number | null, next: number | null) => {
    if (old === null || next === null || old === 0) return false
    const [a, b] = [Math.round(old * 1e6), Math.round(next * 1e6)]
    return b > a * 10 || b * 10 < a
  }
  const near = fc.constantFrom(0, 0.1, 1 / 11, 0.5, 1, 2, 10, 11)
  fc.assert(
    fc.property(
      fc.array(fc.record({ old: prices, fresh: prices, by: nullable(near), known: fc.boolean() }), {
        maxLength: 8,
      }),
      (models) => {
        const scale = (usd: number | null, by: number) =>
          usd === null ? null : Math.round(usd * by * 1e6) / 1e6
        const next = models.map(({ old, fresh, by }, i) =>
          row({
            model: `m${i}`,
            ...(by === null
              ? fresh
              : {
                  inputUsd: scale(old.inputUsd, by)!,
                  outputUsd: scale(old.outputUsd, by)!,
                  cacheReadUsd: scale(old.cacheReadUsd, by),
                  cacheWriteUsd: scale(old.cacheWriteUsd, by),
                }),
          }),
        )
        const before = models.flatMap(({ old, known }, i) =>
          known ? [row({ model: `m${i}`, contextTokens: 5, ...old })] : [],
        )
        const got = acceptPrices(before, next)
        if (!got.ok) throw new Error(got.reason)
        // A list that came with a release isn't held against the prices in use.
        expect(acceptPrices(before, next, { hold: false })).toEqual({
          ok: true,
          rows: next.map((price) => ({ ...price, held: false })),
        })
        got.rows.forEach((taken, i) => {
          const old = before.find(({ model }) => model === taken.model)
          const held = old !== undefined && FIELDS.some((f) => odd(old[f], next[i]![f]))
          expect(taken).toEqual({ ...(held ? old : next[i]), held })
        })
      },
    ),
    { numRuns: 300 },
  )
})

test('exactly 10 times is accepted, also where the product is not exact', () => {
  for (const [old, next] of [
    [0.57, 5.7],
    [5.7, 0.57],
    [0.07, 0.7],
    [1, 10],
  ] as const)
    expect(acceptPrices([row({ inputUsd: old })], [row({ inputUsd: next })])).toMatchObject({
      rows: [{ held: false, inputUsd: next }],
    })
})

test('a paid model that becomes free is held, until it is normal again; a free one may get a price', () => {
  const first = row({ inputUsd: 3 })
  const free = acceptPrices([first], [row({ inputUsd: 0 })])
  if (!free.ok) throw new Error(free.reason)
  expect(free.rows).toEqual([{ ...first, held: true }])
  // Compared with the price in use, so the same odd price stays held.
  expect(acceptPrices(free.rows, [row({ inputUsd: 0 })])).toEqual(free)
  const normal = acceptPrices(free.rows, [row({ inputUsd: 4 })])
  expect(normal).toMatchObject({ rows: [{ inputUsd: 4, held: false }] })
  expect(acceptPrices([row({ inputUsd: 0 })], [row({ inputUsd: 4 })])).toEqual(normal)
})

test('more than 20% of the known models missing refuses the list, exactly 20% does not', () => {
  const known = many(10)
  expect(acceptPrices(known, known.slice(2))).toMatchObject({ ok: true, rows: { length: 8 } })
  expect(acceptPrices(known, [...known.slice(3), row({ model: 'new' })])).toEqual({
    ok: false,
    reason: 'The new price list lacks 3 of 10 models Score knew.',
  })
  // The same model at another provider is another model.
  expect(acceptPrices([row()], [row({ provider: 'google' })]).ok).toBe(false)
  for (const none of [null, []]) expect(acceptPrices(none, known).ok).toBe(true)
})
