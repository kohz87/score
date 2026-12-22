import fc from 'fast-check'
import { expect, test } from 'vitest'
import type { ScoreDb } from '../../src/db/index.ts'
import { costOfCall, createPriceCall } from '../../src/domain/prices/cost.ts'
import { createPriceStore, KEPT_LISTS } from '../../src/domain/prices/store.ts'
import { addProvider, database, iso, NOW, row, usage } from './prices-helpers.ts'

const DAY = 24 * 60 * 60_000
const usd = fc.integer({ min: 0, max: 50 })
const step = fc.oneof(
  { weight: 6, arbitrary: fc.record({ kind: fc.constant('list' as const), usd }) },
  // A row of refused lists can be longer than what is kept.
  { weight: 1, arbitrary: fc.record({ kind: fc.constant('refused' as const), times: fc.nat(40) }) },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant('person' as const), usd }) },
  {
    weight: 2,
    arbitrary: fc.record({
      kind: fc.constant('call' as const),
      provider: fc.constantFrom('main', 'own'),
      input: fc.integer({ min: 1, max: 1_000_000 }),
    }),
  },
  { weight: 2, arbitrary: fc.record({ kind: fc.constant('prune' as const) }) },
)
const all = (db: ScoreDb, sql: string) => db.sqlite.prepare(sql).all()
const ids = (db: ScoreDb, where = '1') =>
  all(db, `SELECT id FROM price_versions WHERE ${where} ORDER BY id`).map((r) => Number(r['id']))

test('deleting old lists changes no earlier cost, and each one can still be worked out again (property)', () => {
  let deleted = 0
  fc.assert(
    fc.property(fc.array(step, { minLength: 40, maxLength: 90 }), (steps) => {
      const db = database()
      addProvider(db, 'main', 'list')
      addProvider(db, 'own', 'person')
      const store = createPriceStore(db)
      const price = createPriceCall(db)
      let n = 0
      let now = NOW
      let given = 0
      for (const action of steps) {
        now += DAY
        const at = iso(now)
        if (action.kind === 'list')
          store.saveList(
            'models.dev',
            `list ${++n}`,
            { ok: true, rows: [{ ...row({ inputUsd: action.usd }), held: false }] },
            at,
          )
        else if (action.kind === 'refused')
          for (let i = 0; i < action.times; i++)
            store.saveList('models.dev', `list ${++n}`, { ok: false, reason: 'No.' }, at)
        else if (action.kind === 'person')
          store.savePersonPrice(
            'own',
            {
              model: 'made-up-large',
              inputUsd: action.usd,
              outputUsd: 1,
              cacheReadUsd: null,
              cacheWriteUsd: null,
            },
            at,
          )
        else if (action.kind === 'call') {
          const { provider: providerId, input } = action
          const cost = price({ providerId, model: 'made-up-large', usage: usage({ input }) })
          const known = cost.kind === 'unknown' ? null : cost
          db.sqlite
            .prepare(
              `INSERT INTO model_calls (run_id, n, purpose, provider_id, model, outcome, input_tokens, output_tokens,
                 cost_usd, price_version, cost_kind, started_at)
               VALUES ('r', ?, 'turn', ?, 'made-up-large', 'ok', ?, 0, ?, ?, ?, ?)`,
            )
            .run(
              ++n,
              providerId,
              input,
              known?.usd ?? null,
              known?.priceVersion ?? null,
              cost.kind,
              at,
            )
        } else {
          const calls = all(db, 'SELECT * FROM model_calls ORDER BY n')
          const current = ['main', 'own'].map((id) =>
            store.currentPrice(id, id === 'main' ? 'openai' : null, 'made-up-large'),
          )
          const status = store.priceStatus(now)
          const lists = ids(db, "source != 'person'")
          const person = ids(db, "source = 'person'")
          const gone = store.pruneLists(now)
          deleted += gone
          expect(all(db, 'SELECT * FROM model_calls ORDER BY n')).toEqual(calls)
          expect(
            ['main', 'own'].map((id) =>
              store.currentPrice(id, id === 'main' ? 'openai' : null, 'made-up-large'),
            ),
          ).toEqual(current)
          expect(store.priceStatus(now)).toEqual(status)
          expect(ids(db, "source = 'person'")).toEqual(person)
          // What is left: the newest ones, those a call names and the one in use. Nothing else.
          const named = new Set(calls.map((call) => call['price_version']))
          const inUse = ids(db, "source != 'person' AND state = 'accepted'").at(-1)
          const kept = lists.filter(
            (id, i) => i >= lists.length - KEPT_LISTS || named.has(id) || id === inUse,
          )
          expect(ids(db, "source != 'person'")).toEqual(kept)
          expect(gone).toBe(lists.length - kept.length)
          expect(all(db, 'PRAGMA foreign_key_check')).toEqual([])
        }
        // A version's number is never given out twice.
        const newest = ids(db).at(-1) ?? 0
        expect(newest).toBeGreaterThanOrEqual(given)
        given = newest
        for (const call of all(db, 'SELECT * FROM model_calls WHERE price_version IS NOT NULL')) {
          const found = db.sqlite
            .prepare('SELECT input_usd FROM model_prices WHERE version_id = ? AND model = ?')
            .get(call['price_version']!, call['model']!)
          const again = costOfCall({
            usage: usage({ input: Number(call['input_tokens']) }),
            pricing: call['provider_id'] === 'main' ? 'list' : 'person',
            price: {
              row: row({ inputUsd: Number(found?.['input_usd']) }),
              version: Number(call['price_version']),
            },
          })
          expect(again).toMatchObject({ usd: call['cost_usd'] })
        }
      }
    }),
    { numRuns: 20 },
  )
  expect(deleted).toBeGreaterThan(0)
})

test('old lists are deleted at most once a day', () => {
  const db = database()
  const store = createPriceStore(db)
  const save = (count: number) => {
    for (let i = 0; i < count; i++)
      store.saveList('models.dev', `${Math.random()}`, { ok: false, reason: 'No.' }, iso(NOW))
  }
  save(KEPT_LISTS + 2)
  expect(store.pruneLists(NOW)).toBe(2)
  save(3)
  expect(store.pruneLists(NOW + 60_000)).toBe(0)
  expect(store.pruneLists(NOW + DAY)).toBe(3)
})
