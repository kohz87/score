import fc from 'fast-check'
import { expect, test } from 'vitest'
import type { ScoreDb } from '../../src/db/index.ts'
import { acceptPrices } from '../../src/domain/prices/accept.ts'
import { createPriceCall } from '../../src/domain/prices/cost.ts'
import { parsePriceList, type PriceRow } from '../../src/domain/prices/parse.ts'
import { createPriceStore } from '../../src/domain/prices/store.ts'
import { addProvider, database, iso, listText, NOW, row, usage } from './prices-helpers.ts'

const MODELS = ['a', 'b', 'c', 'd']
const usd = fc.constantFrom(0, 0.5, 1, 4, 9, 60, 700)
const step = fc.oneof(
  // Four models at most, so one that is missing is already more than 20%.
  fc.record({
    kind: fc.constant('list' as const),
    prices: fc.array(usd, { minLength: 3, maxLength: 4 }),
  }),
  fc.record({ kind: fc.constant('broken' as const) }),
  fc.record({ kind: fc.constant('person' as const), model: fc.constantFrom(...MODELS), usd }),
  fc.record({
    kind: fc.constant('call' as const),
    provider: fc.constantFrom('main', 'own'),
    model: fc.constantFrom(...MODELS),
    input: fc.integer({ min: 1, max: 1_000_000 }),
  }),
)

const odd = (old: number | null, next: number) =>
  old !== null && old > 0 && (next > old * 10 || next * 10 < old)
const calls = (db: ScoreDb) => db.sqlite.prepare('SELECT * FROM model_calls ORDER BY n').all()
const versions = (db: ScoreDb) => [
  ...db.sqlite.prepare('SELECT * FROM price_versions ORDER BY id').all(),
  ...db.sqlite.prepare('SELECT * FROM model_prices ORDER BY version_id, provider, model').all(),
]

test('no list and no price changes an earlier call; no call uses a refused list or an odd price (13 #20, property)', () => {
  fc.assert(
    fc.property(fc.array(step, { minLength: 5, maxLength: 25 }), (steps) => {
      const db = database()
      addProvider(db, 'main', 'list')
      addProvider(db, 'own', 'person')
      const store = createPriceStore(db)
      const price = createPriceCall(db)
      // What each call may cost, kept by the test itself.
      let listed = new Map<string, number>()
      const entered = new Map<string, number>()
      steps.forEach((action, index) => {
        const at = iso(NOW + index * 1000)
        const callsBefore = calls(db)
        const versionsBefore = versions(db)
        if (action.kind === 'broken') {
          store.saveList('models.dev', '<html>', acceptRefused('<html>'), at)
        } else if (action.kind === 'list') {
          const rows: PriceRow[] = action.prices.map((inputUsd, i) =>
            row({ model: MODELS[i]!, inputUsd }),
          )
          const text = listText(rows)
          const parsed = parsePriceList(text)
          if (!parsed.ok) throw new Error(parsed.reason)
          store.saveList('models.dev', text, acceptPrices(store.listInUse(), parsed.rows), at)
          if (rows.length >= listed.size)
            listed = new Map(
              rows.map(({ model, inputUsd }) => {
                const old = listed.get(model) ?? null
                return [model, odd(old, inputUsd) ? old! : inputUsd]
              }),
            )
        } else if (action.kind === 'person') {
          const { model } = action
          const none = { cacheReadUsd: null, cacheWriteUsd: null }
          store.savePersonPrice('own', { model, inputUsd: action.usd, outputUsd: 1, ...none }, at)
          entered.set(model, action.usd)
        } else {
          const { provider, model, input } = action
          const cost = price({ providerId: provider, model, usage: usage({ input }) })
          const each = (provider === 'main' ? listed : entered).get(model)
          if (each === undefined) expect(cost).toEqual({ kind: 'unknown' })
          else expect(cost).toMatchObject({ kind: 'estimated', usd: (input * each) / 1_000_000 })
          const known = cost.kind === 'unknown' ? null : cost
          db.sqlite
            .prepare(
              `INSERT INTO model_calls (run_id, n, purpose, provider_id, model, outcome, input_tokens, output_tokens,
                 cost_usd, price_version, cost_kind, started_at) VALUES ('r', ?, 'turn', ?, ?, 'ok', ?, 0, ?, ?, ?, ?)`,
            )
            .run(
              index + 1,
              provider,
              model,
              input,
              known?.usd ?? null,
              known?.priceVersion ?? null,
              cost.kind,
              at,
            )
        }
        // Everything there was is still there, unchanged.
        expect(calls(db)).toEqual(expect.arrayContaining(callsBefore))
        expect(versions(db)).toEqual(expect.arrayContaining(versionsBefore))
      })
      const refused = db.sqlite
        .prepare(
          `SELECT count(*) AS n FROM model_calls c JOIN price_versions v ON v.id = c.price_version
           WHERE v.state = 'rejected'`,
        )
        .get()
      expect(refused).toEqual({ n: 0 })
    }),
    { numRuns: 25 },
  )
})

const acceptRefused = (text: string) => {
  const parsed = parsePriceList(text)
  if (parsed.ok) throw new Error('This text was meant to be refused')
  return parsed
}
