import type { AgentProfile, WebSearchSetting } from '@score/contract'
import { expect, test } from 'vitest'
import { createPriceStore } from '../../src/domain/prices/store.ts'
import { createSearchModels } from '../../src/domain/web-search/models.ts'
import type { ProviderFor } from '../../src/runtimes/score/types.ts'
import { FakeClock } from '../score/loop-helpers.ts'
import { addAgent, PASSWORD, start, type Joined } from '../score/join-helpers.ts'
import { withPassword } from '../score/r6-helpers.ts'
import { addProvider, database, iso, NOW, row } from '../prices/prices-helpers.ts'

// The setting "Web search" (contract section 24), its default model, and the switch of an agent.

const URL = '/api/settings/web-search'
const BASE = {
  anthropic: 'https://api.anthropic.com/v1',
  openai: 'https://api.openai.com/v1',
  other: 'https://gateway.example/v1',
}
const read = (joined: Joined) => joined.api<WebSearchSetting>('GET', URL)
async function connect(joined: Joined, id: keyof typeof BASE, key = true) {
  const kind = id === 'other' ? 'openai' : id
  await joined.api('POST', '/api/model-providers', {
    ...{ id, kind, label: id, baseUrl: BASE[id], local: false, pricing: 'none' },
  })
  if (key)
    await joined.api('PUT', `/api/model-providers/${id}/key`, {
      ...{ key: 'made-up-key-of-nobody', password: PASSWORD, acceptReaders: [] },
    })
}

test('on by itself with the one connection that can search; with two a person chooses', async () => {
  const joined = await start()
  await withPassword(joined)
  await addAgent(joined)
  expect(await read(joined)).toMatchObject({
    ...{ choice: { use: 'auto' }, now: null, model: null, connections: [] },
  })
  await connect(joined, 'anthropic', false)
  expect((await read(joined)).now).toBeNull()
  await joined.api('PUT', '/api/model-providers/anthropic/key', {
    ...{ key: 'made-up-key-of-nobody', password: PASSWORD, acceptReaders: [] },
  })
  const one = {
    id: 'anthropic',
    label: 'anthropic',
    cost: 'About 1 cent for each search, plus the model.',
  }
  expect(await read(joined)).toMatchObject({ now: one, connections: [one] })

  await connect(joined, 'other')
  const two = await read(joined)
  expect([two.now, two.connections.length]).toEqual([null, 2])
  expect(two.connections[1]!.cost).toBe('What a search costs there isn’t known.')
  const put = (choice: object) => joined.request('PUT', URL, choice)
  const chosen = await put({ use: 'on', providerId: 'other', model: 'a-model' })
  expect(chosen.json()).toMatchObject({ now: { id: 'other' }, model: 'a-model' })
  expect((await put({ use: 'on', providerId: 'helper-models', model: null })).statusCode).toBe(422)
  expect((await put({ use: 'on' })).statusCode).toBe(400)
  expect((await put({ use: 'off' })).json()).toMatchObject({ choice: { use: 'off' }, now: null })
  // Nothing of a key is in any answer, and only a paired browser changes it.
  expect(chosen.body).not.toContain('made-up-key')
  const stranger = await joined.server.app.inject({
    ...{ method: 'PUT', url: URL, headers: { 'x-score-client': 'web' }, payload: { use: 'auto' } },
  })
  expect(stranger.statusCode).toBe(401)
})

test('the switch of an agent is on at first and is kept', async () => {
  const joined = await start()
  await addAgent(joined)
  const profile = '/api/agents/helper/profile'
  expect((await joined.api<AgentProfile>('GET', profile)).webSearch).toBe(true)
  await joined.api('PATCH', profile, { webSearch: false })
  await joined.api('PATCH', profile, { role: 'Other' })
  expect((await joined.api<AgentProfile>('GET', profile)).webSearch).toBe(false)
})

test('the default model is the cheapest by price of the connection’s own list', async () => {
  const db = database()
  addProvider(db, 'openai', 'list')
  const from = { id: 'openai', kind: 'openai', label: 'x', origin: 'https://api.openai.com', pricing: 'list' } as const // prettier-ignore
  const prices = [
    row({ model: 'middle', inputUsd: 1, outputUsd: 8 }),
    row({ model: 'cheap', inputUsd: 0.1, outputUsd: 9 }),
    row({ model: 'measures-texts', inputUsd: 0.01, outputUsd: 0 }),
    row({ model: 'small-window', inputUsd: 0.01, outputUsd: 0.1, contextTokens: 4000 }),
    row({ model: 'not-theirs', inputUsd: 0.01, outputUsd: 0.1 }),
    row({ model: 'of-another', provider: 'google', inputUsd: 0.01, outputUsd: 0.1 }),
  ]
  createPriceStore(db).saveList('bundled', 'x', { ok: true, rows: prices } as never, iso(NOW))
  let list: string[] | null = ['middle', 'cheap', 'measures-texts', 'small-window', 'no-price']
  let asked = 0
  const provider = (() => ({
    listModels: () => {
      asked += 1
      return list ? Promise.resolve(list.map((model) => ({ model }))) : Promise.reject(new Error())
    },
  })) as unknown as ProviderFor
  const make = () => createSearchModels({ db, provider, clock: new FakeClock() })
  const { signal } = new AbortController()
  const models = make()
  expect(await models.inOrder(from, signal)).toEqual(['cheap', 'middle'])
  models.passOver(from, ['cheap'])
  expect(await models.inOrder(from, signal)).toEqual(['middle'])
  // The list is asked for once a day.
  expect(asked).toBe(1)
  // Without an answer the price list knows the vendor's models.
  list = null
  expect((await make().inOrder(from, signal))[0]).toBe('not-theirs')
  // No price, no guess.
  expect(await make().inOrder({ ...from, pricing: 'none' }, signal)).toEqual([])
})
