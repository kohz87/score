import {
  ENGINE_CAPABILITIES,
  ORCH_ACKNOWLEDGEMENT_TEXT,
  type WorkflowDefinition,
} from '@score/contract'
import fc from 'fast-check'
import type { FastifyInstance } from 'fastify'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { buildApp } from '../../src/app.ts'
import { loadConfig } from '../../src/config.ts'
import { reconcileAgents } from '../../src/domain/agents.ts'
import { setRecipeSchedule } from '../../src/domain/recipe-schedules.ts'
import { ensureTeamRoom, teamRoomId } from '../../src/domain/team-room.ts'
import { enginePort, type EnginePort } from '../../src/engines/registry.ts'
import {
  agent,
  definition,
  edge,
  end,
  save,
  wfHarness,
  type Harness,
} from '../workflows/wf-harness.ts'
import { ONLY_DIRECT, scoreStub } from './score-stub.ts'

// RT.R2-9: every way to give an agent work outside its Direct chat, tried with an agent of an engine without rooms.

let h: Harness
let app: FastifyInstance
let port: EnginePort
let headers: Record<string, string>
let stub: Awaited<ReturnType<typeof scoreStub>>
let direct: Record<string, string>
let plainRoom: string

const HERMES = ['lead', 'builder', 'reviewer', 'designer']
const SCORE = ['score-a', 'score-b']

beforeEach(async () => {
  h = await wfHarness()
  stub = await scoreStub(h, SCORE)
  port = enginePort({ port: h.port, db: h.db, score: stub.score })
  app = buildApp({
    config: loadConfig({ SCORE_MODE: 'fake', SCORE_HOME: `${h.dir}/home` }),
    logger: false,
    db: h.db,
    ingest: h.ingest,
    port,
    clock: () => h.scheduler.now(),
    orchestrator: h.orch,
  })
  const paired = await app.inject({
    method: 'POST',
    url: '/api/session/pair',
    headers: { 'x-score-client': 'web' },
    payload: { token: app.pairing.createToken() },
  })
  headers = {
    'x-score-client': 'web',
    cookie: paired.headers['set-cookie']!.toString().split(';')[0]!,
  }
  await reconcileAgents(h.ingest, await port.engines.listAgentDetails())
  const everyone = (await port.engines.listAgents()).map((one) => one.id)
  expect(everyone).toEqual(expect.arrayContaining(SCORE))
  h.db.tx((sqlite) => ensureTeamRoom(sqlite, everyone, now()))
  const rooms = (await call('GET', '/api/rooms')).json() as {
    directs: { id: string; leadAgentId: string }[]
  }
  direct = Object.fromEntries(rooms.directs.map((room) => [room.leadAgentId, room.id]))
  plainRoom = (
    await call('POST', '/api/rooms', { name: 'plain', leadAgentId: 'lead', members: HERMES })
  ).json().id
})
afterEach(async () => {
  await app.close()
  await h.close()
})

const now = () => new Date(h.scheduler.now()).toISOString()
const call = (method: 'GET' | 'POST' | 'PATCH', url: string, payload?: object) =>
  app.inject({ method, url, headers, ...(payload ? { payload } : {}) })
let names = 0
const flow = (agentId: string): WorkflowDefinition =>
  definition(
    [agent('first'), agent('second', { agentId }), end()],
    [edge('first', 'second'), edge('second', 'done')],
  )
const run = {
  gatePolicy: 'none',
  acknowledgement: { text: ORCH_ACKNOWLEDGEMENT_TEXT },
} as const
const DIRECT = (id: string) => `${id} works in its Direct chat only for now.`
const STEP = (id: string) =>
  `${id} works in its Direct chat only for now, so it can’t take workflow steps.`

type Way = (id: string, others: string[]) => Promise<void>
const refuses =
  (
    method: 'POST' | 'PATCH',
    url: (id: string) => string,
    body: (id: string, others: string[]) => object,
    words: (id: string) => string,
    code = 'unsupported_agent',
  ): Way =>
  async (id, others) => {
    const answer = await call(method, url(id), body(id, others))
    expect(answer.statusCode, answer.body).toBe(422)
    expect(answer.json().error.code).toBe(code)
    expect(answer.body).toContain(words(id))
  }
/** The message is taken; the engine refuses the turn, and the reply in the room says why. */
const says =
  (body: (id: string) => object): Way =>
  async (id) => {
    const answer = await call('POST', `/api/rooms/${plainRoom}/messages`, body(id))
    expect(answer.statusCode, answer.body).toBe(200)
    const reply = h.db.sqlite
      .prepare(
        `SELECT m.parts, r.state, r.xtc_hash FROM message_runs r JOIN messages m ON m.id = r.message_id
         WHERE r.parent_message_id = ? AND r.agent_id = ?`,
      )
      .get(answer.json().message.id as string, id)
    expect(reply).toMatchObject({
      parts: expect.stringContaining(ONLY_DIRECT) as string,
      state: 'failed',
      xtc_hash: null,
    })
  }

const WAYS: Record<string, Way> = {
  'a new room': refuses(
    'POST',
    () => '/api/rooms',
    (id, others) => ({ name: `r${++names}`, members: [...others, id] }),
    DIRECT,
  ),
  'a new room it leads': refuses(
    'POST',
    () => '/api/rooms',
    (id) => ({ name: `r${++names}`, leadAgentId: id }),
    DIRECT,
  ),
  'a new team': refuses(
    'POST',
    () => '/api/team-rooms',
    (id, others) => ({
      name: `t${++names}`,
      members: ['lead', ...others, id],
      leadAgentId: 'lead',
    }),
    DIRECT,
  ),
  'a new team it leads': refuses(
    'POST',
    () => '/api/team-rooms',
    (id, others) => ({ name: `t${++names}`, members: [...others, id], leadAgentId: id }),
    DIRECT,
  ),
  'members of a room': refuses(
    'PATCH',
    () => `/api/rooms/${plainRoom}`,
    (id, others) => ({ members: [...others, id] }),
    DIRECT,
  ),
  'the lead of a room': refuses(
    'PATCH',
    () => `/api/rooms/${plainRoom}`,
    (id) => ({ leadAgentId: id }),
    DIRECT,
  ),
  'the lead of the everyone room': refuses(
    'PATCH',
    () => `/api/rooms/${teamRoomId(h.db.sqlite)!}`,
    (id) => ({ leadAgentId: id }),
    DIRECT,
  ),
  'another agent’s Direct chat': refuses(
    'PATCH',
    () => `/api/rooms/${direct['builder']!}`,
    (id) => ({ members: ['builder', id] }),
    DIRECT,
  ),
  'leading a job': refuses(
    'POST',
    () => '/api/orchestrations',
    (id, others) => ({
      goal: 'Write it',
      leadAgentId: id,
      allowedAgents: others.length ? others : ['builder'],
      ...run,
    }),
    (id) => `${id} can’t lead a job yet.`,
  ),
  'the steps of a job': refuses(
    'POST',
    () => '/api/orchestrations',
    (id, others) => ({
      goal: 'Write it',
      leadAgentId: 'lead',
      allowedAgents: [...others, id],
      ...run,
    }),
    (id) => `${id} can’t take job steps yet.`,
  ),
  'advising a job': refuses(
    'POST',
    () => '/api/orchestrations',
    (id) => ({
      goal: 'Write it',
      leadAgentId: 'lead',
      allowedAgents: ['builder'],
      advisorAgentId: id,
      ...run,
    }),
    (id) => `${id} can’t take job steps yet.`,
  ),
  'voting in a job': refuses(
    'POST',
    () => '/api/orchestrations',
    (id) => ({
      goal: 'Write it',
      leadAgentId: 'lead',
      allowedAgents: ['builder'],
      helpers: { voterIds: [id] },
      ...run,
    }),
    (id) => `${id} can’t take job steps yet.`,
  ),
  'a new workflow': refuses(
    'POST',
    () => '/api/workflows',
    (id) => ({ definition: flow(id) }),
    STEP,
    'invalid_definition',
  ),
  'a new version of a workflow': async (id, others) => {
    const workflowId = save(h, flow('builder'))
    await refuses(
      'POST',
      () => `/api/workflows/${workflowId}/versions`,
      () => ({ baseVersion: 1, definition: flow(id) }),
      STEP,
      'invalid_definition',
    )(id, others)
  },
  'starting a stored workflow': async (id, others) => {
    const workflowId = save(h, flow(id))
    const agentMap = ['builder', id].map((agentId) => ({ agentId, incarnation: 'untracked' }))
    await refuses(
      'POST',
      () => '/api/workflow-runs',
      () => ({
        workflowId,
        version: 1,
        inputs: {},
        agentMap,
        acknowledgement: run.acknowledgement,
      }),
      STEP,
      'invalid_definition',
    )(id, others)
  },
  'a schedule’s run': async (id) => {
    const workflowId = save(h, flow(id))
    h.db.tx((sqlite) =>
      setRecipeSchedule(
        sqlite,
        workflowId,
        {
          schedule: 'every 1h',
          timezone: 'UTC',
          roomId: plainRoom,
          enabled: true,
          agentMap: ['builder', id].map((agentId) => ({ agentId, incarnation: 'untracked' })),
          acknowledgement: run.acknowledgement,
        },
        now(),
      ),
    )
    const fired = await call('POST', `/api/workflows/${workflowId}/schedule/run`, {})
    expect(fired.statusCode, fired.body).toBe(409)
    expect(fired.json().error.message).toContain('can’t start as it is')
  },
  'an @mention in a room it isn’t in': says((id) => ({ text: `@${id} have a look` })),
  'a message addressed to it in a room it isn’t in': says((id) => ({
    text: 'Have a look',
    to: [id],
  })),
}

test('no way in gives a Score agent work outside its Direct chat', async () => {
  const tried = new Set<string>()
  const attempt = async (way: string, id: string, others: string[]) => {
    tried.add(way)
    await WAYS[way]!(id, others)
    // In no room but its own chat, no turn of it started anywhere else, and nothing waits to be.
    const places = h.db.sqlite
      .prepare(
        `SELECT DISTINCT r.id, r.kind FROM rooms r, json_each(r.members) m
         WHERE m.value IN (SELECT id FROM agent_profiles) OR r.lead_agent_id IN (SELECT id FROM agent_profiles)`,
      )
      .all() as { id: string }[]
    expect(places.map((room) => room.id).sort()).toEqual(SCORE.map((one) => direct[one]!).sort())
    expect(stub.started).toEqual([])
    expect(h.rows('SELECT 1 FROM orchestrations')).toEqual([])
    for (const id of SCORE)
      expect(
        h.rows("SELECT 1 FROM message_runs WHERE agent_id = ? AND state = 'pending'", id),
      ).toEqual([])
  }
  for (const way of Object.keys(WAYS)) await attempt(way, 'score-a', ['builder'])
  await fc.assert(
    fc.asyncProperty(
      fc.constantFrom(...Object.keys(WAYS)),
      fc.constantFrom(...SCORE),
      fc.uniqueArray(fc.constantFrom('builder', 'reviewer', 'designer'), { maxLength: 3 }),
      attempt,
    ),
    { numRuns: 40 },
  )
  expect(tried.size).toBe(Object.keys(WAYS).length)
  expect(stub.refused.length).toBeGreaterThan(0)
  // In its own chat it works, and the turn is told nothing about acting.
  const sent = await call('POST', `/api/rooms/${direct['score-a']!}/messages`, { text: 'Hello' })
  expect(sent.statusCode, sent.body).toBe(200)
  expect(stub.started).toMatchObject([{ agentId: 'score-a', roomId: direct['score-a'] }])
})

test('the everyone room of a server with Score agents holds the others', () => {
  const row = h.db.sqlite
    .prepare('SELECT members FROM rooms WHERE id = ?')
    .get(teamRoomId(h.db.sqlite)!) as { members: string }
  expect(JSON.parse(row.members)).toEqual([...HERMES].sort())
})

test('the contract’s table is the one switch: with rooms, lead and worker on, the same doors open', async () => {
  const table = ENGINE_CAPABILITIES.score as { rooms: boolean; lead: boolean; worker: boolean }
  Object.assign(table, { rooms: true, lead: true, worker: true })
  try {
    const room = await call('POST', '/api/team-rooms', {
      name: 'mixed',
      members: ['lead', 'score-a'],
      leadAgentId: 'score-a',
    })
    expect(room.statusCode, room.body).toBe(201)
    const checked = await call('POST', '/api/workflows/validate', { definition: flow('score-a') })
    expect(checked.json()).toMatchObject({ ok: true, issues: [] })
    const job = await call(
      'GET',
      '/api/orchestrations/preflight?leadAgentId=score-a&allowedAgents=score-b',
    )
    expect(job.statusCode, job.body).toBe(200)
    await reconcileAgents(h.ingest, [
      { ...(await port.engines.listAgentDetails())[0]!, role: 'changed' },
    ])
    const row = h.db.sqlite
      .prepare('SELECT members FROM rooms WHERE id = ?')
      .get(teamRoomId(h.db.sqlite)!) as { members: string }
    expect(JSON.parse(row.members)).toEqual([...HERMES, ...SCORE].sort())
  } finally {
    Object.assign(table, { rooms: false, lead: false, worker: false })
  }
})
