import type { FastifyInstance } from 'fastify'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { buildApp } from '../../src/app.ts'
import { awaitTurns } from '../helpers/await-turns.ts'
import { loadConfig } from '../../src/config.ts'
import { enginePort } from '../../src/engines/registry.ts'
import { wfHarness, type Harness } from '../workflows/wf-harness.ts'
import { NOW } from './engines-helpers.ts'
import { hermesTeam } from './hermes-beside.ts'
import { scoreStub } from './score-stub.ts'
import { scoreCanNothing } from './score-can.ts'

scoreCanNothing()

// RT.R2-9 part B 5: a Score agent's model in its chat comes from the person's own providers, never from Hermes's list.

let h: Harness
let app: FastifyInstance
let headers: Record<string, string>
let stub: Awaited<ReturnType<typeof scoreStub>>
let roomId: string

beforeEach(async () => {
  h = await wfHarness({ team: hermesTeam })
  stub = await scoreStub(h, ['score-a'])
  app = awaitTurns(
    buildApp({
      config: loadConfig({ SCORE_MODE: 'fake', SCORE_HOME: `${h.dir}/home` }),
      logger: false,
      db: h.db,
      ingest: h.ingest,
      port: enginePort({ port: h.port, db: h.db, score: stub.score }),
      clock: () => h.scheduler.now(),
    }),
    h.ingest,
  )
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
  const rooms = (await call('GET', '/api/rooms')).json() as {
    directs: { id: string; leadAgentId: string }[]
  }
  roomId = rooms.directs.find((room) => room.leadAgentId === 'score-a')!.id
})
afterEach(async () => {
  await app.close()
  await h.close()
  vi.restoreAllMocks()
})

const call = (method: 'GET' | 'POST' | 'PUT', url: string, payload?: object) =>
  app.inject({ method, url, headers, ...(payload ? { payload } : {}) })
const pick = (model: string, provider?: string) =>
  call('PUT', `/api/rooms/${roomId}/models/score-a`, { model, ...(provider ? { provider } : {}) })

test('a provider that exists is taken as given, one that is removed or unknown is refused, none is the profile’s', async () => {
  const lists = vi.spyOn(h.port, 'listModels')
  const settings = vi.spyOn(h.port, 'readModelSettings')
  const taken = await pick('example-small', 'example')
  expect(taken.statusCode, taken.body).toBe(200)
  expect(taken.json().current).toMatchObject({
    model: 'example-small',
    provider: 'example',
    label: 'example-small',
  })
  const none = await pick('fast')
  expect(none.json().current).toMatchObject({ model: 'fast', provider: null, label: 'fast' })
  h.db.sqlite
    .prepare("UPDATE model_providers SET removed_at = ?, updated_at = ? WHERE id = 'example'")
    .run(NOW, NOW)
  for (const provider of ['example', 'nowhere']) {
    const refused = await pick('example-small', provider)
    expect(refused.statusCode).toBe(400)
    expect(refused.json().error).toMatchObject({
      code: 'bad_request',
      message: 'Choose one of your providers.',
    })
  }
  expect(lists).not.toHaveBeenCalled()
  expect(settings).not.toHaveBeenCalled()
})

test('the turn runs on the chosen model and provider, and Try another keeps both', async () => {
  await pick('example-small', 'example')
  await call('POST', `/api/rooms/${roomId}/messages`, { text: 'Name the release' })
  expect(stub.started).toMatchObject([{ model: 'example-small', provider: 'example' }])
  await stub.finish(stub.started[0]!.runId)
  // The chat has moved on to another model since: another answer still runs on what the first one did.
  await pick('example-large', 'example')
  const { message_id } = h.db.sqlite
    .prepare("SELECT message_id FROM message_runs WHERE agent_id = 'score-a'")
    .get() as { message_id: string }
  const again = await call('POST', `/api/rooms/${roomId}/messages/${message_id}/retry`, {
    another: true,
  })
  expect(again.statusCode, again.body).toBe(202)
  await vi.waitFor(() => expect(stub.started).toHaveLength(2))
  expect(stub.started[1]).toMatchObject({ model: 'example-small', provider: 'example' })
  const stored = h.db.sqlite
    .prepare("SELECT model, provider FROM message_runs WHERE agent_id = 'score-a'")
    .all()
  expect(stored).toEqual(Array(2).fill({ model: 'example-small', provider: 'example' }))
})
