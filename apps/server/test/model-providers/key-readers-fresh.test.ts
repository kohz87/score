import { afterEach, expect, test, vi } from 'vitest'
import { buildApp } from '../../src/app.ts'
import { providerKeys, takeEnvironmentKeys } from '../../src/auth/provider-keys.ts'
import { sealer } from '../../src/auth/sealing.ts'
import { loadConfig } from '../../src/config.ts'
import { providerRow } from '../../src/domain/model-providers.ts'
import { absentPort } from '../../src/engines/absent-port.ts'
import { enginePort } from '../../src/engines/registry.ts'
import { createIngest } from '../../src/hub/ingest.ts'
import type { ScoreParts } from '../../src/start-server-score.ts'
import { database } from '../prices/prices-helpers.ts'
import { newHome } from '../score/join-helpers.ts'
import { agent, body, madeUpKey, PASSWORD, ROOT, world } from './model-providers-helpers.ts'

afterEach(() => vi.useRealTimers())

test('in live mode the readers of a key are those Hermes names now, not those Score last knew', async () => {
  const home = newHome()
  const db = database()
  const ingest = createIngest(db)
  const team = [agent('lead')]
  const port = enginePort({
    port: { ...absentPort({ mode: 'live' }), listAgents: async () => [...team] },
    db,
  })
  const keys = providerKeys({
    sealer: () => sealer(Buffer.alloc(32, 7)),
    environment: takeEnvironmentKeys({}),
  })
  const app = buildApp({
    config: loadConfig({ SCORE_MODE: 'live', SCORE_HOME: home }),
    logger: false,
    db,
    ingest,
    port,
    score: {
      ...{ keys, asks: {}, webSearch: {} },
      tools: {
        sandboxes: { localOffer: () => ({ ready: false, reason: 'No.' }) },
        mcp: { signIns: {} },
      },
    } as unknown as ScoreParts,
  })
  try {
    const paired = await app.inject({
      method: 'POST',
      url: '/api/session/pair',
      headers: { 'x-score-client': 'web' },
      payload: { token: app.pairing.createToken() },
    })
    const cookie = paired.headers['set-cookie']!.toString().split(';')[0]!
    const ask = (method: 'GET' | 'POST' | 'PUT', url: string, payload?: object) =>
      app.inject({
        method,
        url,
        headers: { 'x-score-client': 'web', cookie },
        ...(payload ? { payload } : {}),
      })
    const readers = async () =>
      (await ask('GET', `${ROOT}/key-readers`))
        .json()
        .items.map((r: { agentId: string }) => r.agentId)
    await ask('PUT', '/api/session/security/password', { password: PASSWORD })
    expect((await ask('POST', ROOT, body)).statusCode).toBe(201)
    // Score's directory of agents is filled here, and later answers from what it knew.
    await ask('GET', '/api/agents')
    expect(await readers()).toEqual(['lead'])
    team.push(agent('builder'))
    // The routes of the pages answer from what Score last knew.
    const known = (await ask('GET', '/api/agents')).json().items
    expect(known.map((one: { id: string }) => one.id)).not.toContain('builder')
    expect(await readers()).toEqual(['builder', 'lead'])
    team.push(agent('reviewer'))
    const refused = await ask('PUT', `${ROOT}/example/key`, {
      key: madeUpKey(),
      password: PASSWORD,
      acceptReaders: ['builder', 'lead'],
    })
    expect(refused.statusCode).toBe(409)
    expect(refused.json().error.code).toBe('readers_changed')
    expect(providerRow(db.sqlite, 'example')?.keySealed).toBeNull()
  } finally {
    await app.close()
  }
})

test('agents that are not listed within 10 seconds: 503, and no key is stored', async () => {
  const { request, team, db } = await world()
  expect((await request('POST', '', body)).statusCode).toBe(201)
  team.list = () => new Promise(() => {})
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  for (const ask of [
    () => request('GET', '/key-readers'),
    () =>
      request('PUT', '/example/key', {
        key: madeUpKey(),
        password: PASSWORD,
        acceptReaders: ['lead'],
      }),
  ]) {
    let answered = false
    const answer = ask().finally(() => (answered = true))
    // The request needs a few turns of the event loop before it asks for the agents.
    for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve))
    await vi.advanceTimersByTimeAsync(9_000)
    expect(answered).toBe(false)
    await vi.advanceTimersByTimeAsync(1_100)
    const response = await answer
    expect(response.statusCode).toBe(503)
    expect(response.json().error.code).toBe('agents_unknown')
  }
  expect(providerRow(db.sqlite, 'example')?.keySealed).toBeNull()
})
