import { AgentContextSchema, AgentEffortsSchema, CHAT_EFFORT_LEVELS } from '@score/contract'
import fc from 'fast-check'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { buildApp } from '../../src/app.ts'
import { loadConfig } from '../../src/config.ts'
import { migrate, openDatabase, type ScoreDb } from '../../src/db/index.ts'
import { chatEffortsOfRoom, effortForTurn } from '../../src/domain/chat-efforts.ts'
import { reserveMessageRun } from '../../src/domain/message-runs-turns.ts'
import { insertProvider } from '../../src/domain/model-providers.ts'
import { keepProviderWindows } from '../../src/domain/prices/provider-windows.ts'
import { createPriceStore } from '../../src/domain/prices/store.ts'
import { patchScoreAgent } from '../../src/domain/score-agents/store.ts'
import type { EnginePort } from '../../src/engines/registry.ts'
import { registerPriceRoutes } from '../../src/http/prices.ts'
import { createIngest } from '../../src/hub/ingest.ts'
import { FakeScheduler } from '../helpers/fake-scheduler.ts'
import { scoreTeam } from '../helpers/score-team.ts'

// S6-1 and S6-3: what Score knows of the model of its own agents and of the coding programs is answered without Hermes,
// which is away in every test here.

const NOW = '2026-12-26T00:00:00.000Z'
let dir: string
let db: ScoreDb
let port: EnginePort
let app: ReturnType<typeof buildApp>
let headers: { 'x-score-client': string; cookie: string }
/** What Hermes was asked; each time it doesn't answer. */
let asked: string[]

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'score-known-'))
  db = openDatabase(join(dir, 'score.db'))
  migrate(db, fileURLToPath(new URL('../../migrations/', import.meta.url)))
  const scheduler = new FakeScheduler()
  const ingest = createIngest(db, { clock: () => scheduler.now() })
  asked = []
  let away = false
  const gone = (name: string) => () => {
    asked.push(name)
    return away ? Promise.reject(new Error('Hermes is away')) : Promise.resolve([])
  }
  const reads = ['listAgents', 'listAgentDetails', 'listModels', 'readModelSettings']
  port = scoreTeam({
    ...{ db, ingest, scheduler },
    port: Object.fromEntries(reads.map((name) => [name, gone(name)])),
  }).port
  await port.start(ingest)
  app = buildApp({ config: loadConfig({ SCORE_MODE: 'fake' }), logger: false, db, ingest, port })
  registerPriceRoutes(app, { db, job: undefined })
  const paired = await app.inject({
    ...{ method: 'POST', url: '/api/session/pair', headers: { 'x-score-client': 'web' } },
    payload: { token: app.pairing.createToken() },
  })
  const cookie = paired.headers['set-cookie']!.toString().split(';')[0]!
  headers = { 'x-score-client': 'web', cookie }
  db.tx((sqlite) => {
    sqlite
      .prepare(
        `INSERT INTO rooms (id, name, kind, members, created_at, updated_at, role, routing)
         VALUES ('room-1', 'Room', 'room', '["builder","coder"]', ?, ?, 'room', 'exchanges')`,
      )
      .run(NOW, NOW)
    for (const kind of ['anthropic', 'openai', 'google'] as const)
      insertProvider(sqlite, {
        ...{ id: kind, kind, label: kind, local: false, pricing: 'list' },
        baseUrl: `https://${kind}.invalid/v1`,
      }, NOW) // prettier-ignore
  })
  away = true
  asked = []
})
afterEach(async () => {
  await app.close()
  await port.stop()
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

const runs = (providerId: string, model: string, effort: string | null = null) =>
  db.tx((sqlite) =>
    patchScoreAgent(sqlite, 'builder', { model: { providerId, model }, effort }, NOW),
  )
const program = (runtime: string, model: string | null, effort: string | null) =>
  db.tx((sqlite) => {
    sqlite.prepare("DELETE FROM coding_agents WHERE id = 'coder'").run()
    sqlite
      .prepare(
        `INSERT INTO coding_agents (id, name, runtime, model, effort, workspace, permission, color, shape, created_at)
         VALUES ('coder', 'coder', ?, ?, ?, '/tmp', 'read-only', '#4FD1A5', 'hexagon', ?)`,
      )
      .run(runtime, model, effort, NOW)
  })
const efforts = async (agentId: string, query = '') => {
  const answer = await app.inject({
    ...{ method: 'GET', url: `/api/agents/${agentId}/efforts${query}`, headers },
  })
  expect([answer.statusCode, asked]).toEqual([200, []])
  const { own, levels } = AgentEffortsSchema.parse(answer.json())
  return { own, levels }
}
const context = async (agentId: string) => {
  const answer = await app.inject({
    ...{ method: 'GET', url: `/api/agents/${agentId}/context`, headers },
  })
  expect([answer.statusCode, asked]).toEqual([200, []])
  return AgentContextSchema.parse(answer.json())
}

test('the efforts of an agent of Score are those of its model, and none where the model has none', async () => {
  expect(await efforts('builder')).toEqual({ own: null, levels: ['low', 'medium', 'high'] })
  runs('anthropic', 'claude-opus-4-6', 'high')
  expect(await efforts('builder')).toEqual({
    ...{ own: 'high', levels: ['low', 'medium', 'high', 'max'] },
  })
  for (const [providerId, model] of [
    ['anthropic', 'claude-haiku-4-5'],
    ['anthropic', 'claude-sonnet-4-5-20250929'],
    ['openai', 'gpt-4o'],
    ['google', 'gemini-2.5-flash-lite'],
  ] as const) {
    runs(providerId, model)
    expect([model, await efforts('builder')]).toEqual([model, { own: null, levels: [] }])
  }
})

test('the efforts of Claude Code and Codex agents come from Score too', async () => {
  program('claude-code', 'opus', 'max')
  expect(await efforts('coder')).toEqual({ own: 'max', levels: [...CHAT_EFFORT_LEVELS] })
  program('claude-code', 'claude-haiku-4-5', null)
  expect(await efforts('coder')).toEqual({ own: null, levels: [] })
  program('codex', null, null)
  expect((await efforts('coder')).levels).toEqual(['minimal', 'low', 'medium', 'high', 'xhigh'])
  program('codex', 'gpt-5-codex', 'low')
  expect(await efforts('coder')).toEqual({ own: 'low', levels: ['low', 'medium', 'high'] })
})

test('a chat with a model of its own offers the levels of that model, and drops one it doesn’t take', async () => {
  runs('anthropic', 'claude-opus-4-6')
  const put = (effort: string) =>
    app.inject({
      ...{ method: 'PUT', url: '/api/rooms/room-1/efforts/builder', payload: { effort } },
      headers: { ...headers, 'idempotency-key': `e-${effort}` },
    })
  expect((await put('max')).statusCode).toBe(200)
  db.sqlite
    .prepare(
      `INSERT INTO chat_models (room_id, agent_id, model, provider, label, set_at)
       VALUES ('room-1', 'builder', 'claude-haiku-4-5', 'anthropic', 'Haiku', ?)`,
    )
    .run(NOW)
  expect((await efforts('builder')).levels).toContain('max')
  expect((await efforts('builder', '?roomId=room-1')).levels).toEqual([])
  expect((await put('low')).json().error.message).toBe('builder has no effort Score can set.')
  const turn = { roomId: 'room-1', agentId: 'builder', turnId: 'none' }
  expect(db.tx((sqlite) => effortForTurn(sqlite, turn))).toMatchObject({
    ...{ effort: null, drafts: [{ data: { reason: 'model' } }] },
  })
  expect(chatEffortsOfRoom(db.sqlite, 'room-1')).toEqual([])
})

test('a level kept from another model is not said, because it isn’t sent', async () => {
  runs('anthropic', 'claude-opus-4-6', 'max')
  expect((await efforts('builder')).own).toBe('max')
  runs('anthropic', 'claude-haiku-4-5', 'max')
  expect(await efforts('builder')).toEqual({ own: null, levels: [] })
  program('claude-code', 'claude-haiku-4-5', 'high')
  expect(await efforts('coder')).toEqual({ own: null, levels: [] })
})

test('a message that asks for another model runs without a level that one doesn’t take, and the chat keeps it', () => {
  runs('anthropic', 'claude-opus-4-6')
  db.sqlite.prepare("INSERT INTO chat_efforts VALUES ('room-1', 'builder', 'max', ?)").run(NOW)
  const at = (model: string) =>
    db.tx((sqlite) => {
      const parentMessageId = `m-${model}`
      sqlite
        .prepare(
          `INSERT INTO messages (id, room_id, author_kind, "to", parts, refs, streaming, created_at, updated_at)
           VALUES (?, 'room-1', 'you', '[]', '[]', '[]', 0, ?, ?)`,
        )
        .run(parentMessageId, NOW, NOW)
      const reply = reserveMessageRun(
        sqlite,
        {
          ...{ parentMessageId, chainId: parentMessageId, roomId: 'room-1', agentId: 'builder' },
          ...{ hop: 0, input: 'Look', agents: ['builder'], model },
        },
        NOW,
      )
      const turnId = reply.slice('reply:'.length)
      return effortForTurn(sqlite, { roomId: 'room-1', agentId: 'builder', turnId })
    })
  expect(at('claude-haiku-4-5')).toEqual({ effort: null, drafts: [] })
  expect(at('claude-opus-4-6')).toEqual({ effort: 'max', drafts: [] })
  expect(chatEffortsOfRoom(db.sqlite, 'room-1')).toHaveLength(1)
})

/** A run of the agent that used tokens, made by a call of `providerId`. */
const ran = (model: string, providerId: string) =>
  db.tx((sqlite) => {
    sqlite.prepare("DELETE FROM runs WHERE id = 'r1'").run()
    sqlite.prepare("DELETE FROM model_calls WHERE run_id = 'r1'").run()
    sqlite
      .prepare(
        `INSERT INTO runs (id, profile, origin, runtime, model, status, started_at, updated_at, input_tokens, output_tokens, score_turn_id)
         VALUES ('r1', 'builder', 'score', 'score', ?1, 'completed', ?2, ?2, 1000, 200, 't1')`,
      )
      .run(model, NOW)
    sqlite
      .prepare(
        `INSERT INTO model_calls (run_id, n, purpose, provider_id, model, outcome, started_at)
         VALUES ('r1', 1, 'turn', ?, ?, 'started', ?)`,
      )
      .run(providerId, model, NOW)
  })

test('the context length: the provider’s own list, else what the person typed, else nobody knows', async () => {
  expect((await context('builder')).contextLength).toBeNull()
  const put = (contextTokens?: number | null) =>
    app.inject({
      ...{ method: 'PUT', url: '/api/model-providers/demo/prices' },
      headers: { ...headers, 'idempotency-key': `p-${contextTokens}` },
      payload: {
        ...{ model: 'fake-large', inputUsd: 1, outputUsd: 1 },
        ...{ cacheReadUsd: null, cacheWriteUsd: null },
        ...(contextTokens === undefined ? {} : { contextTokens }),
      },
    })
  expect((await put(32_000)).statusCode).toBe(204)
  expect((await context('builder')).contextLength).toBe(32_000)
  // Another price says nothing about it.
  expect((await put()).statusCode).toBe(204)
  expect((await context('builder')).contextLength).toBe(32_000)
  const prices = await app.inject({ url: '/api/model-providers/demo/prices', headers })
  expect(prices.json().contextTokens).toEqual([{ model: 'fake-large', tokens: 32_000 }])
  const provider = { id: 'demo', origin: 'https://models.invalid' }
  keepProviderWindows(db, provider, [{ model: 'fake-large', contextTokens: 64_000 }])
  expect((await context('builder')).contextLength).toBe(64_000)
  keepProviderWindows(db, provider, [])
  expect((await put(null)).statusCode).toBe(204)
  expect((await context('builder')).contextLength).toBeNull()
})

test('the context length is that of the endpoint the last run used, not of another with a model of the same name', async () => {
  keepProviderWindows(db, { id: 'openai', origin: 'https://openai.invalid' }, [
    { model: 'made-up', contextTokens: 200_000 },
  ])
  runs('demo', 'made-up')
  ran('made-up', 'openai')
  expect(await context('builder')).toMatchObject({
    ...{ model: 'made-up', tokens: { input: 1000, output: 200 }, contextLength: 200_000 },
  })
  ran('made-up', 'demo')
  expect((await context('builder')).contextLength).toBeNull()
  // A program doesn't say how much its model takes.
  program('codex', 'gpt-5-codex', null)
  expect(await context('coder')).toMatchObject({ model: 'gpt-5-codex', contextLength: null })
})

test('property: a context length is only ever one that somebody said', async () => {
  const tokens = fc.option(fc.integer({ min: 1000, max: 1_000_000 }))
  await fc.assert(
    fc.asyncProperty(tokens, tokens, async (listed, typed) => {
      keepProviderWindows(db, { id: 'demo', origin: 'https://models.invalid' }, [
        { model: 'fake-large', contextTokens: listed },
      ])
      createPriceStore(db).savePersonPrice(
        'demo',
        {
          ...{ model: 'fake-large', inputUsd: 1, outputUsd: 1 },
          ...{ cacheReadUsd: null, cacheWriteUsd: null, contextTokens: typed },
        },
        NOW,
      )
      expect((await context('builder')).contextLength).toBe(listed ?? typed)
    }),
    { numRuns: 25 },
  )
})

test('keeping its jobs on the model it has now names the endpoint Score keeps for the agent', async () => {
  runs('openai', 'gpt-5')
  const at = { headers: { ...headers, 'idempotency-key': 'job' } }
  const made = await app.inject({
    ...{ method: 'POST', url: '/api/agents/builder/routines', ...at },
    payload: { title: 'Daily', prompt: 'Look.', schedule: '0 9 * * *', timezone: 'UTC' },
  })
  expect(made.statusCode).toBe(200)
  asked = []
  const pinned = await app.inject({
    ...{ method: 'POST', url: '/api/agents/builder/routines/pin', payload: {} },
    headers: { ...headers, 'idempotency-key': 'pin' },
  })
  expect([pinned.statusCode, pinned.json().pinned, asked]).toEqual([200, [made.json().id], []])
  const { items } = (await app.inject({ url: '/api/agents/builder/routines', headers })).json()
  expect(items[0]).toMatchObject({ model: 'gpt-5', provider: 'openai' })
})

test('an agent nobody knows is still not found, and Hermes is asked for its own', async () => {
  const answer = await app.inject({ url: '/api/agents/nobody/efforts', headers })
  expect(answer.statusCode).toBeGreaterThanOrEqual(404)
  expect(asked).toEqual(['listAgents'])
})
