import type { PersonPriceRequest } from '@score/contract'
import fc from 'fast-check'
import type { FastifyInstance } from 'fastify'
import { afterEach, expect, test } from 'vitest'
import { buildApp } from '../../src/app.ts'
import { loadConfig } from '../../src/config.ts'
import type { PriceJob } from '../../src/domain/prices/job.ts'
import { createPriceStore } from '../../src/domain/prices/store.ts'
import { registerPriceRoutes } from '../../src/http/prices.ts'
import { addProvider, database, nullable } from './prices-helpers.ts'

const apps: FastifyInstance[] = []
afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()))
})

async function world(checkNow?: PriceJob['checkNow']) {
  const db = database()
  const app = buildApp({ config: loadConfig({ SCORE_MODE: 'fake' }), logger: false, db })
  apps.push(app)
  registerPriceRoutes(app, { db, job: checkNow && { checkNow } })
  const paired = await app.inject({
    method: 'POST',
    url: '/api/session/pair',
    headers: { 'x-score-client': 'web' },
    payload: { token: app.pairing.createToken() },
  })
  const cookie = paired.headers['set-cookie']!.toString().split(';')[0]!
  const request = (
    method: 'GET' | 'PUT' | 'POST',
    url: string,
    payload?: object,
    headers: object = {},
  ) =>
    app.inject({
      method,
      url,
      headers: { 'x-score-client': 'web', cookie, ...headers },
      ...(payload ? { payload } : {}),
    })
  return { app, db, store: createPriceStore(db), request }
}
const body: PersonPriceRequest = {
  model: 'made-up',
  inputUsd: 1,
  outputUsd: 2,
  cacheReadUsd: null,
  cacheWriteUsd: 0,
}

test('the setting, and a check that failed', async () => {
  const { store, request } = await world(async () => {
    store.noteProblem('Made up.')
    return { ok: false, reason: 'Made up.' }
  })
  const settings = '/api/settings/prices'
  expect((await request('GET', settings)).json()).toMatchObject({ updateDaily: true })
  const off = await request('PUT', settings, { updateDaily: false })
  expect(off.json()).toMatchObject({ updateDaily: false, lastProblem: null })
  expect((await request('GET', settings)).json()).toEqual(off.json())
  expect((await request('PUT', settings, { updateDaily: 'no' })).statusCode).toBe(400)
  const checked = await request('POST', `${settings}/check`)
  expect(checked.statusCode).toBe(200)
  expect(checked.json()).toEqual({ ...off.json(), lastProblem: 'Made up.' })
})

test('without a job a check is refused', async () => {
  const { request } = await world()
  const response = await request('POST', '/api/settings/prices/check')
  expect(response.statusCode).toBe(409)
  expect(response.json().error).toEqual({
    code: 'unsupported',
    message: "Prices aren't checked in fake mode.",
  })
})

test('writes need the paired browser, and a repeated request writes once', async () => {
  let checks = 0
  const { app, db, request } = await world(async () => {
    checks++
    return { ok: true }
  })
  addProvider(db, 'mine', 'person')
  const url = '/api/model-providers/mine/prices'
  for (const [method, path, payload] of [
    ['PUT', '/api/settings/prices', { updateDaily: false }],
    ['POST', '/api/settings/prices/check', {}],
    ['PUT', url, body],
  ] as const) {
    const headers = { 'x-score-client': 'web' }
    const refused = await app.inject({ method, url: path, headers, payload })
    expect(refused.statusCode, path).toBe(401)
  }
  expect(checks).toBe(0)
  const versions = () => db.sqlite.prepare('SELECT count(*) AS n FROM price_versions').get()
  expect(versions()).toEqual({ n: 0 })
  for (let i = 0; i < 2; i++) {
    const saved = await request('PUT', url, body, { 'idempotency-key': 'k1' })
    expect([saved.statusCode, saved.body]).toEqual([204, ''])
    await request('POST', '/api/settings/prices/check', undefined, { 'idempotency-key': 'k2' })
  }
  expect(versions()).toEqual({ n: 1 })
  expect(checks).toBe(1)
})

test('an unknown or removed provider is 404, a price out of range 400, and no answer is cached', async () => {
  const { db, request } = await world()
  addProvider(db, 'gone', 'person', { removed: true })
  addProvider(db, 'mine', 'none')
  for (const id of ['gone', 'nobody'])
    for (const response of [
      await request('GET', `/api/model-providers/${id}/prices`),
      await request('PUT', `/api/model-providers/${id}/prices`, body),
    ]) {
      expect(response.statusCode).toBe(404)
      expect(response.headers['cache-control']).toBe('no-store')
    }
  const url = '/api/model-providers/mine/prices'
  for (const bad of [{ inputUsd: -1 }, { outputUsd: 100_001 }, { model: 'a\nb' }, { held: true }])
    expect((await request('PUT', url, { ...body, ...bad })).statusCode).toBe(400)
  const empty = await request('GET', url)
  expect(empty.json()).toEqual({ items: [] })
  expect(empty.headers['cache-control']).toBe('no-store')
})

test('GET gives the last price of each model of that provider, and it is the one in use (property)', async () => {
  const usd = fc.double({ min: 0, max: 100_000, noNaN: true }).map((n) => n + 0)
  const price = fc.record({
    model: fc.constantFrom('a', 'B', 'é/x', '😀'),
    inputUsd: usd,
    outputUsd: usd,
    cacheReadUsd: nullable(usd),
    cacheWriteUsd: nullable(usd),
  })
  const puts = fc.array(fc.tuple(fc.constantFrom('one', 'two'), price), { maxLength: 12 })
  await fc.assert(
    fc.asyncProperty(puts, async (list) => {
      const { app, db, store, request } = await world()
      addProvider(db, 'one', 'person')
      addProvider(db, 'two', 'none')
      const last = { one: new Map<string, object>(), two: new Map<string, object>() }
      for (const [id, sent] of list) {
        const saved = await request('PUT', `/api/model-providers/${id}/prices`, sent)
        expect(saved.statusCode).toBe(204)
        last[id].set(sent.model, sent)
      }
      for (const id of ['one', 'two'] as const) {
        const { items } = (await request('GET', `/api/model-providers/${id}/prices`)).json() as {
          items: PersonPriceRequest[]
        }
        const names = [...last[id].keys()].sort()
        expect(items).toEqual(names.map((name) => last[id].get(name)))
        for (const item of items)
          expect(store.currentPrice(id, 'openai', item.model)?.row).toMatchObject(item)
      }
      await app.close()
    }),
    { numRuns: 12 },
  )
})
