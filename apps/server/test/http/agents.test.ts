import { AgentSummarySchema, ShapeSchema } from '@score/contract'
import { rmSync } from 'node:fs'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { buildApp } from '../../src/app.ts'
import { loadConfig } from '../../src/config.ts'
import { updateProjectedAgent } from '../../src/domain/agents.ts'
import { AgentDetailSchema } from '@score/contract'
import { setup } from '../helpers/test-db.ts'
import type { EnginePort } from '../../src/engines/registry.ts'
import { scoreTeam } from '../helpers/score-team.ts'

let env: ReturnType<typeof setup>
let app: ReturnType<typeof buildApp>
let port: EnginePort
let cookie: string
beforeEach(async () => {
  env = setup()
  port = scoreTeam({ db: env.db, ingest: env.ingest }).port
  app = buildApp({
    config: loadConfig({ SCORE_MODE: 'fake' }),
    logger: false,
    port,
    db: env.db,
    ingest: env.ingest,
  })
  // As a team that nobody has given colours or shapes.
  env.db.sqlite.exec('DELETE FROM agent_styles')
  const paired = await app.inject({
    method: 'POST',
    url: '/api/session/pair',
    headers: { 'x-score-client': 'web' },
    payload: { token: app.pairing.createToken() },
  })
  cookie = paired.headers['set-cookie']!.toString().split(';')[0]!
})
afterEach(async () => {
  vi.restoreAllMocks()
  await app.close()
  await env.ingest.close()
  env.db.close()
  rmSync(env.home, { recursive: true, force: true })
})
const patch = (
  body: object,
  headers: Record<string, string> = { 'x-score-client': 'web', cookie },
  agent = 'builder',
) => app.inject({ method: 'PATCH', url: `/api/agents/${agent}/style`, headers, payload: body })
function styleEvents() {
  return env.db.sqlite
    .prepare(
      "SELECT data FROM events WHERE type = 'agent.updated' AND json_extract(data, '$.id') = 'builder'",
    )
    .all()
}
test('fake list and detail expose all four neutral agents from a fenced projection', async () => {
  const response = await app.inject('/api/agents')
  expect(response.statusCode).toBe(200)
  const list = response.json()
  expect(list.items.map((item: { id: string }) => item.id)).toEqual([
    'builder',
    'designer',
    'lead',
    'reviewer',
  ])
  expect(list.asOfSeq).toBe(4)
  for (const agent of list.items) {
    expect(AgentSummarySchema.safeParse(agent).success).toBe(true)
    const detail = await app.inject(`/api/agents/${agent.id}`)
    expect(detail.statusCode).toBe(200)
    expect(AgentDetailSchema.safeParse(detail.json()).success).toBe(true)
    expect(AgentSummarySchema.parse(detail.json())).toEqual(agent)
  }
  expect((await app.inject('/api/agents')).json().asOfSeq).toBe(list.asOfSeq)
  expect((await app.inject('/api/agents/missing')).statusCode).toBe(404)
})
test('style patch persists, emits once, replays receipts and survives app/adapter restart', async () => {
  await app.inject('/api/agents')
  const headers = { 'x-score-client': 'web', cookie, 'idempotency-key': 'style-test' }
  const response = await patch({ color: '#123456', shape: 'hexagon' }, headers)
  expect(response.statusCode).toBe(200)
  expect(response.json().style).toEqual({
    color: '#123456',
    shape: 'hexagon',
  })
  expect((await patch({ shape: 'hexagon', color: '#123456' }, headers)).json()).toEqual(
    response.json(),
  )
  expect(styleEvents()).toHaveLength(2)
  expect((await patch({ shape: 'star' }, headers)).statusCode).toBe(409)
  expect(
    env.db.sqlite.prepare('SELECT * FROM agent_styles WHERE agent_id = ?').get('builder'),
  ).toMatchObject({ color: '#123456', shape: 'hexagon', updated_at: expect.any(String) })
  await app.close()
  app = buildApp({
    config: loadConfig({ SCORE_MODE: 'fake' }),
    logger: false,
    port: scoreTeam({ db: env.db, ingest: env.ingest }).port,
    db: env.db,
    ingest: env.ingest,
  })
  expect((await app.inject('/api/agents/builder')).json().style).toEqual(response.json().style)
})
test('concurrent partial patches merge through ingest without losing a field', async () => {
  const results = await Promise.all([patch({ color: '#abcdef' }), patch({ shape: 'cross' })])
  expect(results.map((result) => result.statusCode)).toEqual([200, 200])
  expect((await app.inject('/api/agents/builder')).json().style).toEqual({
    color: '#abcdef',
    shape: 'cross',
  })
})
test('unchanged style produces no additional event, but stores the override', async () => {
  const agent = (await app.inject('/api/agents/builder')).json()
  const before = styleEvents().length
  expect((await patch(agent.style)).statusCode).toBe(200)
  expect(styleEvents()).toHaveLength(before)
  expect(env.db.sqlite.prepare('SELECT * FROM agent_styles').all()).toHaveLength(1)
})
test('agent changes of an engine preserve styles and update projections in the same transaction', async () => {
  await patch({ color: '#112233', shape: 'pill' })
  const builder = (await port.engines.listAgents()).find((agent) => agent.id === 'builder')!
  await env.ingest.submit({
    ...{ source: 'test', identity: 'style-update' },
    apply({ sqlite }) {
      const data = updateProjectedAgent(sqlite, { ...builder, status: 'working' })
      return [{ type: 'agent.updated', data }]
    },
  })
  const row = env.db.sqlite.prepare('SELECT detail FROM agents_proj WHERE id = ?').get('builder')!
  expect(JSON.parse(String(row.detail))).toMatchObject({
    status: 'working',
    style: { color: '#112233', shape: 'pill' },
  })
  expect(JSON.parse(String(styleEvents().at(-1)!.data))).toMatchObject({
    status: 'working',
    style: { color: '#112233', shape: 'pill' },
  })
})
test.each([
  {},
  { color: 'red' },
  { color: '#123' },
  { shape: 'unknown' },
  { color: null },
  { extra: true },
  { shape: 'dodecagon' },
])('invalid style %j is rejected', async (body) => {
  expect((await patch(body)).statusCode).toBe(400)
  expect(env.db.sqlite.prepare('SELECT * FROM agent_styles').all()).toEqual([])
})
test('guard and CSRF are enforced before writes; unknown agent returns 404', async () => {
  expect((await patch({ shape: 'star' }, { 'x-score-client': 'web' })).statusCode).toBe(401)
  expect((await patch({ shape: 'star' }, { cookie })).statusCode).toBe(403)
  expect(
    (
      await patch(
        { shape: 'star' },
        { cookie, 'x-score-client': 'web', origin: 'https://untrusted.example' },
      )
    ).statusCode,
  ).toBe(403)
  expect((await patch({ shape: 'star' }, undefined, 'missing')).statusCode).toBe(404)
  expect(env.db.sqlite.prepare('SELECT * FROM agent_styles').all()).toEqual([])
})
test('failed ingest rolls back style, projection and event together', async () => {
  await app.inject('/api/agents')
  env.db.sqlite.exec(
    "CREATE TRIGGER reject_style BEFORE INSERT ON events WHEN NEW.type = 'agent.updated' AND json_extract(NEW.data, '$.style.shape') = 'cross' BEGIN SELECT RAISE(ABORT, 'fixture failure'); END",
  )
  expect((await patch({ shape: 'cross' })).statusCode).toBe(500)
  expect(env.db.sqlite.prepare('SELECT * FROM agent_styles').all()).toEqual([])
  expect((await app.inject('/api/agents/builder')).json().style.shape).toBe('ball')
})

test('PLAN 10.2: the new shapes persist, merge with the rest, emit, and survive a restart', async () => {
  await app.inject('/api/agents')
  const first = await patch({ shape: 'cloud', color: '#0A0B0C' })
  expect(first.statusCode).toBe(200)
  expect(first.json().style).toEqual({ color: '#0A0B0C', shape: 'cloud' })
  expect(env.db.sqlite.prepare('SELECT color, shape FROM agent_styles').all()).toEqual([
    { color: '#0A0B0C', shape: 'cloud' },
  ])
  const events = styleEvents().map((row) => JSON.parse(String(row.data)).style)
  expect(events.at(-1)).toMatchObject({ shape: 'cloud' })
  const count = events.length
  // The same style again changes nothing and says nothing.
  expect((await patch({ shape: 'cloud' })).statusCode).toBe(200)
  expect(styleEvents()).toHaveLength(count)
  await app.close()
  app = buildApp({
    config: loadConfig({ SCORE_MODE: 'fake' }),
    logger: false,
    port: scoreTeam({ db: env.db, ingest: env.ingest }).port,
    db: env.db,
    ingest: env.ingest,
  })
  expect((await app.inject('/api/agents/builder')).json().style).toMatchObject({ shape: 'cloud' })
})
test('PLAN 10.2: every one of the 20 shapes is accepted by the style route', async () => {
  for (const shape of ShapeSchema.options) {
    const response = await patch({ shape })
    expect(response.statusCode, shape).toBe(200)
    expect(response.json().style.shape).toBe(shape)
  }
})
test('PLAN 11.11: a removed look or pack in a patch is ignored, and a patch with only those does nothing', async () => {
  await app.inject('/api/agents')
  const forged = { rev: 'forged', activities: ['idle'], name: null, credits: null, floor: 0 }
  const response = await patch({ shape: 'moon', look: 'ring', pack: forged })
  expect(response.statusCode).toBe(200)
  expect(response.json().style).toEqual({ color: expect.any(String), shape: 'moon' })
  expect((await patch({ pack: forged })).statusCode).toBe(400)
  expect((await patch({ look: 'ring' })).statusCode).toBe(400)
})
