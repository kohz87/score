import fc from 'fast-check'
import { expect, test } from 'vitest'
import { keepProviderWindows } from '../../src/domain/prices/provider-windows.ts'
import { createPriceStore } from '../../src/domain/prices/store.ts'
import { FakeProvider } from '../../src/runtimes/score/fake-provider.ts'
import { body, world } from '../model-providers/model-providers-helpers.ts'
import { addProvider, database, iso, NOW, row } from './prices-helpers.ts'

// GATE-1c: the context length of a model the public price list lacks was unknown, although the provider's own list says it.

const ORIGIN = 'https://models.example'

test('opening the models of a provider is enough to know how much each takes', async () => {
  const db = database()
  const { request } = await world({
    db,
    provider: () => ({
      stream: () => new FakeProvider().stream({} as never),
      listModels: async () => [
        { model: 'made-up-new', label: 'New', contextTokens: 200_000 },
        { model: 'made-up-silent', label: 'Silent', contextTokens: null },
      ],
    }),
  })
  expect((await request('POST', '', body)).statusCode).toBe(201)
  const store = createPriceStore(db)
  expect(store.windowOf('example', 'made-up-new')).toBeNull()
  expect((await request('GET', '/example/models')).statusCode).toBe(200)
  expect(store.windowOf('example', 'made-up-new')).toBe(200_000)
  expect(store.windowOf('example', 'made-up-silent')).toBeNull()
  expect(store.windowOf('example', 'toString')).toBeNull()
})

test('the price list goes first, and another address behind the same id knows nothing', () => {
  const db = database()
  const store = createPriceStore(db)
  addProvider(db, 'main', 'none')
  addProvider(db, 'typed', 'none', { origin: ORIGIN })
  const rows = [{ ...row(), held: false }]
  store.saveList('models.dev', 'one', { ok: true, rows }, iso(NOW))
  const { origin } = db.sqlite
    .prepare("SELECT origin FROM model_providers WHERE id = 'main'")
    .get() as { origin: string }
  const said = [
    { model: 'made-up-large', contextTokens: 7 },
    { model: 'made-up-new', contextTokens: 8 },
  ]
  keepProviderWindows(db, { id: 'main', origin }, said)
  expect(store.windowOf('main', 'made-up-large')).toBe(100_000)
  expect(store.windowOf('main', 'made-up-new')).toBe(8)
  keepProviderWindows(db, { id: 'typed', origin: 'https://before.example' }, said)
  expect(store.windowOf('typed', 'made-up-new')).toBeNull()
  keepProviderWindows(db, { id: 'typed', origin: ORIGIN }, said)
  expect(store.windowOf('typed', 'made-up-new')).toBe(8)
})

test('property: what is known is exactly what the newest list of the provider said', () => {
  const db = database()
  const store = createPriceStore(db)
  addProvider(db, 'typed', 'none', { origin: ORIGIN })
  const list = fc.uniqueArray(
    fc.record({
      model: fc.oneof(fc.string({ minLength: 1, maxLength: 8 }), fc.constantFrom('a', 'b', 'c')),
      contextTokens: fc.option(fc.integer({ min: 1, max: 10_000_000 })),
    }),
    { selector: (item) => item.model, maxLength: 8 },
  )
  fc.assert(
    fc.property(list, list, (before, now) => {
      keepProviderWindows(db, { id: 'typed', origin: ORIGIN }, before)
      keepProviderWindows(db, { id: 'typed', origin: ORIGIN }, now)
      for (const { model } of [...before, ...now]) {
        const said = now.find((item) => item.model === model)?.contextTokens ?? null
        expect(store.windowOf('typed', model)).toBe(said)
      }
    }),
  )
})
