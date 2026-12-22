import { expect, test } from 'vitest'
import { insertScoreAgent } from '../../src/domain/score-agents/store.ts'
import { insertProvider } from '../../src/domain/model-providers.ts'
import { FakeProvider } from '../../src/runtimes/score/fake-provider.ts'
import { ModelError, TurnError, type ModelProvider } from '../../src/runtimes/score/types.ts'
import {
  body,
  madeUpKey,
  PASSWORD,
  refusal,
  ROOT,
  withProvider,
  world,
} from './model-providers-helpers.ts'

const NOW = '2026-12-23T10:00:00.000Z'

test('a provider is made, listed, changed and removed, and its id is not used again', async () => {
  const { request } = await world()
  const made = await request('POST', '', { ...body, baseUrl: 'HTTPS://Models.Example/v1//' })
  expect(made.statusCode).toBe(201)
  const provider = { ...body, key: null, keyProblem: null, inUseBy: [] }
  expect(made.json()).toEqual(provider)
  expect((await request('GET', '')).json()).toEqual({ items: [provider] })
  const renamed = await request('PATCH', '/example', { label: 'Other', pricing: 'person' })
  expect(renamed.json()).toEqual({ ...provider, label: 'Other', pricing: 'person' })
  expect(refusal(await request('POST', '', body))).toEqual([409, 'conflict'])
  expect((await request('DELETE', '/example')).statusCode).toBe(204)
  expect((await request('GET', '')).json()).toEqual({ items: [] })
  expect(refusal(await request('POST', '', body))).toEqual([409, 'conflict'])
  for (const [method, url, payload] of [
    ['PATCH', '/example', { label: 'x' }],
    ['DELETE', '/example', undefined],
    ['PUT', '/example/key', { key: madeUpKey(), password: PASSWORD, acceptReaders: ['lead'] }],
    ['DELETE', '/example/key', { password: PASSWORD }],
    ['GET', '/example/models', undefined],
  ] as const)
    expect([method, url, ...refusal(await request(method, url, payload))]).toEqual([
      method,
      url,
      404,
      'not_found',
    ])
})

test.each([
  [{ baseUrl: 'http://models.example' }, 'bad_address'],
  [{ baseUrl: 'https://192.168.1.4' }, 'bad_address'],
  [{ baseUrl: 'http://169.254.169.254', local: true }, 'bad_address'],
  [{ baseUrl: 'https://models.example/?a=1' }, 'bad_address'],
  // Under the limit as typed, over it as stored.
  [{ baseUrl: `https://models.example/${'é'.repeat(300)}` }, 'bad_address'],
  [{ pricing: 'list' }, 'bad_request'],
  [{ pricing: 'free' }, 'bad_request'],
  [{ kind: 'anthropic', pricing: 'list' }, 'bad_request'],
])('%j is refused, also as a change', async (over, code) => {
  const { request } = await withProvider({}, 'kind' in over ? { kind: over.kind } : {})
  expect(refusal(await request('POST', '', { ...body, id: 'second', ...over }))).toEqual([
    422,
    code,
  ])
  const change: Record<string, unknown> = { ...over }
  delete change['kind']
  const changed = await request('PATCH', '/example', { ...change, password: PASSWORD })
  expect(refusal(changed)).toEqual([422, code])
  expect((await request('GET', '')).json().items).toHaveLength(1)
})

test('list prices need a known address and stay true through later changes', async () => {
  const known = { kind: 'openai', baseUrl: 'https://api.openai.com/v1', pricing: 'list' }
  const { request, row } = await withProvider({}, known)
  const away = { baseUrl: 'https://proxy.example', password: PASSWORD }
  expect(refusal(await request('PATCH', '/example', away))).toEqual([422, 'bad_request'])
  expect(row()?.pricing).toBe('list')
  expect((await request('PATCH', '/example', { ...away, pricing: 'none' })).statusCode).toBe(200)
  const local = { ...body, id: 'here', baseUrl: 'http://localhost:9999', local: true }
  expect((await request('POST', '', { ...local, pricing: 'free' })).statusCode).toBe(201)
  expect(refusal(await request('PATCH', '/here', { local: false }))).toEqual([422, 'bad_address'])
})

test('a name SQLite would cut short is refused, so the list can always be read', async () => {
  const { request } = await withProvider()
  for (const label of ['\0', 'two\nlines', 'half \ud800']) {
    const sent = JSON.stringify({ ...body, id: 'second', label })
    const json = { 'content-type': 'application/json' }
    expect(refusal(await request('POST', '', sent, json))).toEqual([400, 'bad_request'])
  }
  expect((await request('GET', '')).statusCode).toBe(200)
})

test('a provider an agent uses, as its model or a fallback, stays', async () => {
  const { db, request } = await withProvider()
  insertProvider(db.sqlite, { ...body, id: 'other', kind: 'openai', pricing: 'none' }, NOW)
  const agent = { role: '', effort: null, name: 'Writer' }
  const own = { providerId: 'example', model: 'm' }
  const other = { providerId: 'other', model: 'm' }
  insertScoreAgent(db.sqlite, { ...agent, id: 'writer', model: own, fallbacks: [] }, NOW)
  insertScoreAgent(db.sqlite, { ...agent, id: 'editor', model: other, fallbacks: [own] }, NOW)
  const refused = await request('DELETE', '/example')
  expect(refusal(refused)).toEqual([409, 'provider_in_use'])
  expect(refused.json().error.details).toEqual(['editor', 'writer'])
  expect((await request('GET', '')).json().items[0].inUseBy).toEqual(['editor', 'writer'])
  db.sqlite.prepare('UPDATE agent_profiles SET removed_at = ?').run(NOW)
  expect((await request('DELETE', '/example')).statusCode).toBe(204)
})

test('writes need the paired browser, and a repeated one writes once', async () => {
  const { app, request, row } = await withProvider()
  for (const [method, url, payload] of [
    ['POST', '', body],
    ['PATCH', '/example', { label: 'x' }],
    ['DELETE', '/example', undefined],
    ['PUT', '/example/key', { key: madeUpKey(), password: PASSWORD, acceptReaders: ['lead'] }],
    ['DELETE', '/example/key', { password: PASSWORD }],
  ] as const) {
    const response = await app.inject({
      method,
      url: `${ROOT}${url}`,
      headers: { 'x-score-client': 'web' },
      ...(payload ? { payload } : {}),
    })
    expect(refusal(response)).toEqual([401, 'not_paired'])
    expect(response.headers['cache-control']).toBe('no-store')
  }
  expect(row()).toMatchObject({ label: 'Example', keySealed: null })
  const once = { 'idempotency-key': 'one' }
  const first = await request('POST', '', { ...body, id: 'second' }, once)
  const again = await request('POST', '', { ...body, id: 'second' }, once)
  expect([again.statusCode, again.json()]).toEqual([201, first.json()])
})

test('the models of a provider: odd entries are left out, and what goes wrong is a sentence', async () => {
  let listModels: ModelProvider['listModels'] = (signal) => new FakeProvider().listModels(signal)
  const { request } = await withProvider({
    provider: () => ({
      stream: () => new FakeProvider().stream({} as never),
      listModels: (s) => listModels(s),
    }),
  })
  const models = async () => request('GET', '/example/models')
  expect((await models()).json().items).toHaveLength(2)
  const good = { model: 'made-up', label: 'Made up', contextTokens: null }
  listModels = async () => [{ ...good, model: 'two\nlines' }, { ...good, contextTokens: 0 }, good]
  expect((await models()).json()).toEqual({ items: [good] })
  for (const error of [new ModelError('auth', { status: 401 }), new TurnError('no_key')]) {
    listModels = async () => {
      throw error
    }
    expect(refusal(await models())).toEqual([502, 'provider_error'])
  }
  expect((await models()).json().error.message).toBe(
    'This provider has no usable key. Add it in Settings, Connections.',
  )
})
