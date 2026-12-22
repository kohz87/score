import { expect, test } from 'vitest'
import { createPriceStore } from '../../src/domain/prices/store.ts'
import { addProvider, database, iso, NOW, row } from './prices-helpers.ts'

const DAY = 24 * 60 * 60_000
const good = (...rows: ReturnType<typeof row>[]) => ({
  ok: true as const,
  rows: rows.map((r) => ({ ...r, held: false })),
})
const count = (db: ReturnType<typeof database>) =>
  db.sqlite.prepare('SELECT count(*) AS n FROM price_versions').get()

test('the status: no list, a good one, an unchanged one, a refused one, one that got old', () => {
  const db = database()
  const store = createPriceStore(db)
  const empty = {
    updateDaily: true,
    source: 'none',
    fetchedAt: null,
    stale: false,
    held: 0,
    lastProblem: null,
  }
  expect(store.priceStatus(NOW)).toEqual(empty)
  store.saveList(
    'models.dev',
    'one',
    {
      ok: true,
      rows: [
        { ...row(), held: true },
        { ...row({ model: 'b' }), held: false },
      ],
    },
    iso(NOW),
  )
  const held = { ...empty, source: 'models.dev', fetchedAt: iso(NOW), held: 1 }
  expect(store.priceStatus(NOW)).toEqual(held)
  // Unchanged: a new time and no new version.
  store.saveList('models.dev', 'one', good(row()), iso(NOW + DAY))
  expect(count(db)).toEqual({ n: 1 })
  expect(store.priceStatus(NOW)).toEqual({ ...held, fetchedAt: iso(NOW + DAY) })
  // Refused: a version with its reason, and the old prices stay in use.
  store.saveList('models.dev', 'two', { ok: false, reason: 'No good.' }, iso(NOW + 2 * DAY))
  expect(count(db)).toEqual({ n: 2 })
  const after = { ...held, fetchedAt: iso(NOW + DAY), lastProblem: 'No good.' }
  expect(store.priceStatus(NOW + 8 * DAY)).toEqual(after)
  expect(store.priceStatus(NOW + 8 * DAY + 1)).toEqual({ ...after, stale: true })
  expect(store.currentPrice('x', 'openai', 'b')?.version).toBe(1)
  store.setUpdateDaily(false)
  expect(store.priceStatus(NOW).updateDaily).toBe(false)
})

test('a model the newest list lacks has no price and no window, whatever an older list says', () => {
  const db = database()
  const store = createPriceStore(db)
  addProvider(db, 'main', 'none')
  addProvider(db, 'typed', 'none', { origin: 'https://models.example' })
  store.saveList('models.dev', 'one', good(row(), row({ model: 'old' })), iso(NOW))
  expect(store.windowOf('main', 'old')).toBe(100_000)
  store.saveList('bundled', 'two', good(row({ contextTokens: null })), iso(NOW + 1))
  expect(store.currentPrice('main', 'openai', 'old')).toBeNull()
  expect(store.windowOf('main', 'old')).toBeNull()
  expect(store.windowOf('main', 'made-up-large')).toBeNull()
  expect(store.windowOf('typed', 'made-up-large')).toBeNull()
  expect(store.currentPrice('main', 'openai', 'made-up-large')).toEqual({
    row: row({ contextTokens: null }),
    version: 2,
  })
  expect(store.currentPrice('main', null, 'made-up-large')).toBeNull()
})
