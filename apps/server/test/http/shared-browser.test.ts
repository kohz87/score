import { ENGINE_CAPABILITIES } from '@score/contract'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { createDeskScreens, type DeskScreens } from '../../src/desks/screen-port.ts'
import { createScoreLease, type ScoreLease } from '../../src/desks/score-lease.ts'
import { DeskError, type DeskPaths, type DeskState } from '../../src/desks/types.ts'
import { buildApp } from '../../src/app.ts'
import { loadConfig } from '../../src/config.ts'
import type { ScoreDb } from '../../src/db/index.ts'
import { patchScoreAgent } from '../../src/domain/score-agents/store.ts'
import { enginePort } from '../../src/engines/registry.ts'
import { FakePort } from '../../src/hermes/fake/fake-port.ts'
import { createIngest, type Ingest } from '../../src/hub/ingest.ts'
import { dir } from '../db-helpers.ts'
import { deskFolder, screenLine, takeOverDb } from '../desks/made-up-screen.ts'
import { NOW, recordingScore, storeProfile, storeRun } from '../engines/engines-helpers.ts'
import { FakeScheduler } from '../helpers/fake-scheduler.ts'

// RT.R6-7: the screens of Score's own desks over HTTP: an agent's by its own path, the shared browser by its own.

const SHARED = '/api/shared-browser'
const WRITER = '/api/agents/writer/bot-screen'
const PASSWORD = 'correct horse battery'
const SENTENCE =
  'The shared browser is off until you have agreed that Chrome runs there without its own sandbox.'

let db: ScoreDb
let ingest: Ingest
let hermes: FakePort
let app: ReturnType<typeof buildApp>
let headers: Record<string, string>
let folder: Awaited<ReturnType<typeof deskFolder>>
let lease: ScoreLease
let screens: DeskScreens
let on: Set<string>
let refused: string | null
let full: boolean
const { screen } = ENGINE_CAPABILITIES.score

beforeEach(async () => {
  // As RT.R6-8 sets it, when the desks are joined.
  Object.assign(ENGINE_CAPABILITIES.score, { screen: true })
  db = takeOverDb()
  folder = await deskFolder()
  on = new Set(['writer'])
  refused = null
  full = false
  ingest = createIngest(db)
  hermes = new FakePort(1, { db, scheduler: new FakeScheduler() }, false)
  await hermes.start(ingest)
  storeProfile(db, 'writer', 'score')
  storeProfile(db, 'shared', 'score')
  for (const id of ['writer', 'shared']) {
    const now = NOW
    db.sqlite.prepare('UPDATE agent_profiles SET screen = 1, updated_at = ? WHERE id = ?').run(now, id) // prettier-ignore
  }
  const clock = {
    now: Date.now,
    sleep: (ms: number, signal: AbortSignal) =>
      new Promise<void>((resolve, reject) => {
        const timer = setTimeout(resolve, ms)
        signal.addEventListener('abort', () => (clearTimeout(timer), reject(new Error('over'))))
      }),
  }
  lease = createScoreLease({
    ...{ clock, running: (id) => on.has(id), used: () => undefined },
    letGo: () => Promise.resolve(),
  })
  let state: DeskState = 'off'
  screens = createDeskScreens({
    ...{ lease, db },
    connect: () => screenLine(() => undefined),
    desks: {
      pathsOf: (id) => (on.has(id) ? folder.paths : null),
      state: (id) => ({
        state: on.has(id) ? 'running' : refused ? 'unavailable' : state,
        reason: refused ?? (state === 'starting' ? 'It waits.' : null),
      }),
      open: (id, signal) =>
        new Promise<DeskPaths>((resolve, reject) => {
          if (refused) return reject(new DeskError(refused))
          if (full) {
            state = 'starting'
            signal.addEventListener('abort', () => reject(new DeskError('It was stopped.')))
            return
          }
          on.add(id)
          resolve(folder.paths)
        }),
    },
  })
  const [known] = await hermes.listAgentDetails()
  const { score } = recordingScore([
    { ...known!, id: 'writer', name: 'writer', runtime: 'score', engine: 'score' },
  ])
  const port = enginePort({ port: hermes, db, score, desks: screens })
  app = buildApp({
    ...{ config: loadConfig({ SCORE_MODE: 'fake', SCORE_HOME: dir }), logger: false },
    ...{ db, ingest, port },
  })
  headers = await pair()
  expect((await get('/api/agents')).statusCode).toBe(200)
  await app.inject({
    ...{ method: 'PUT', url: '/api/session/security/password', headers },
    payload: { password: PASSWORD },
  })
  await post('/api/session/security/lock', {})
})
afterEach(async () => {
  Object.assign(ENGINE_CAPABILITIES.score, { screen })
  await screens.close()
  await hermes.stop()
  await app.close()
  await ingest.close()
  folder.close()
})

async function pair() {
  const paired = await app.inject({
    ...{ method: 'POST', url: '/api/session/pair', headers: { 'x-score-client': 'web' } },
    payload: { token: app.pairing.createToken() },
  })
  const cookie = paired.headers['set-cookie']!.toString().split(';')[0]!
  return { 'x-score-client': 'web', cookie }
}
let key = 0
const post = (url: string, payload: object, as = headers) =>
  app.inject({
    ...{ method: 'POST', url, payload },
    headers: { ...as, 'idempotency-key': `k-${++key}` },
  })
const get = (url: string, as = headers) => app.inject({ method: 'GET', url, headers: as })
const take = (base: string, as = headers) => post(`${base}/take-over`, { password: PASSWORD }, as)
const EVENTS = [{ k: 'key', keysym: 0x61, down: true }]

test('without pairing nothing of the shared browser is answered', async () => {
  const stranger = { 'x-score-client': 'web' }
  for (const path of ['', '/frame'])
    expect((await get(SHARED + path, stranger as typeof headers)).statusCode, path).toBe(401)
  for (const path of ['take-over', 'input', 'heartbeat', 'hand-back'])
    expect((await post(`${SHARED}/${path}`, {}, stranger as typeof headers)).statusCode).toBe(401)
})

test('“You drive” opens the shared browser, with the password only; its picture and keys are the taker’s', async () => {
  expect((await get(SHARED)).json()).toEqual({ state: 'off' })
  expect((await post(`${SHARED}/take-over`, { password: 'wrong' })).statusCode).toBe(403)
  expect(on.has('shared')).toBe(false)
  const taken = await take(SHARED)
  expect(taken.statusCode, taken.body).toBe(200)
  const { takeoverId } = taken.json() as { takeoverId: string }
  expect(lease.lease('shared').holder).toBe('human')
  expect((await get(SHARED)).json()).toMatchObject({ state: 'running', control: { takeoverId } })
  expect((await get(`${SHARED}/frame`)).headers['content-type']).toBe('image/png')

  const other = await pair()
  expect((await get(SHARED, other)).json()).toEqual({ state: 'human' })
  expect((await get(`${SHARED}/frame`, other)).statusCode).toBe(409)
  for (const path of ['input', 'heartbeat']) {
    const body = path === 'input' ? { takeoverId, events: EVENTS } : { takeoverId }
    expect((await post(`${SHARED}/${path}`, body, other)).statusCode).toBe(409)
    expect((await post(`${SHARED}/${path}`, body)).statusCode).toBe(204)
  }
  expect((await take(SHARED, other)).statusCode).toBe(409)
  await post(`${SHARED}/hand-back`, { takeoverId }, other)
  expect(lease.lease('shared').holder).toBe('human')
  expect((await post(`${SHARED}/hand-back`, { takeoverId })).statusCode).toBe(204)
  expect(lease.lease('shared').holder).toBe('agent')
})

test('until the owner has agreed, the page gets the sentence, and nothing is opened', async () => {
  refused = SENTENCE
  expect((await get(SHARED)).json()).toEqual({ state: 'unavailable', reason: SENTENCE })
  const answer = await take(SHARED)
  expect([answer.statusCode, answer.json().error.message]).toEqual([503, SENTENCE])
  expect(on.has('shared')).toBe(false)
})

test('with three screens on, the person is told at once instead of standing in the line', async () => {
  full = true
  const answer = await take(SHARED)
  expect([answer.statusCode, answer.json().error.message]).toEqual([
    503,
    'Three screens are already on. Turn one off, then open the shared browser again.',
  ])
})

test('an agent’s take-over is worth nothing for the shared browser, and the other way round', async () => {
  const own = (await take(WRITER)).json() as { takeoverId: string }
  const shared = (await take(SHARED)).json() as { takeoverId: string }
  for (const [base, { takeoverId }] of [
    [SHARED, own],
    [WRITER, shared],
    ['/api/agents/builder/bot-screen', own],
  ] as const) {
    expect((await post(`${base}/input`, { takeoverId, events: EVENTS })).statusCode).toBe(409)
    expect((await post(`${base}/heartbeat`, { takeoverId })).statusCode).toBe(409)
    await post(`${base}/hand-back`, { takeoverId })
  }
  expect([lease.lease('writer').holder, lease.lease('shared').holder]).toEqual(['human', 'human'])
  expect((await take(`${SHARED}/writer`)).statusCode).toBe(404)
})

test('Hermes’ screens stay Hermes’: a take-over there never reaches a desk', async () => {
  const taken = await take('/api/agents/builder/bot-screen')
  expect(taken.statusCode, taken.body).toBe(200)
  expect(lease.lease('builder').holder).toBe('agent')
  expect((await get('/api/agents/builder/bot-screen')).json()).toMatchObject({ state: 'running' })
})

test('a Score agent’s desk answers under its own path; with the switch off, a sentence', async () => {
  expect((await get(WRITER)).json()).toMatchObject({ state: 'running', width: 4, height: 2 })
  on.delete('writer')
  expect((await get(WRITER)).json()).toEqual({ state: 'off', kind: 'browser' })
  patchScoreAgent(db.sqlite, 'writer', { screen: false }, NOW)
  expect((await get(WRITER)).json()).toEqual({
    state: 'unavailable',
    reason: 'Turn on “Browser” or “Desktop” on this agent’s page first.',
    why: 'switched_off',
  })
})

test('the Screens page finds the session of a Score agent’s run', async () => {
  storeRun(db, 'run-1', 'writer', 'score')
  db.sqlite.exec("UPDATE runs SET session_id = 'own-session' WHERE id = 'run-1'")
  expect((await get('/api/agents/writer/watch')).json()).toMatchObject({ sessionId: 'own-session' })
})

test('R6-7f: an agent that is called “shared” never leads to the shared browser', async () => {
  on.add('shared')
  const port = enginePort({ port: hermes, db, desks: screens })
  expect(await port.botScreenStatus('shared', 'me')).toMatchObject({ state: 'unavailable' })
  expect(await port.botScreenFrame('shared', 'me')).toMatchObject({ state: 'unavailable' })
  await expect(port.botScreenTake!('shared', 'me')).rejects.toThrow()
  await expect(port.botScreenInput!('shared', 'me', 'x', [])).rejects.toThrow()
  expect(lease.lease('shared').holder).toBe('agent')
  // Without desks the port has none to offer.
  expect(enginePort({ port: new FakePort(1, {}, false) }).desks).toBeUndefined()
})
