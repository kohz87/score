import { AgentQuestionListSchema, RoomSchema, type Message } from '@score/contract'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { buildApp } from '../../src/app.ts'
import { awaitTurns } from '../helpers/await-turns.ts'
import { loadConfig } from '../../src/config.ts'
import { migrate, openDatabase, type ScoreDb } from '../../src/db/index.ts'
import { createIngest, type Ingest } from '../../src/hub/ingest.ts'
import { messageFromRow } from '../../src/domain/rooms.ts'
import { FakeScheduler } from '../helpers/fake-scheduler.ts'
import { onMentions } from '../helpers/on-mentions.ts'
import type { EnginePort, ScoreEngine } from '../../src/engines/registry.ts'
import type { Begun, Played } from '../helpers/scripted-lead.ts'
import { scoreTeam } from '../helpers/score-team.ts'

// 2.3.0 (decision 128): agent questions end to end; the model is made up.
let dir: string
let db: ScoreDb
let ingest: Ingest
let port: EnginePort
let engine: ScoreEngine
let scheduler: FakeScheduler
let app: ReturnType<typeof buildApp>
let headers: { 'x-score-client': string; cookie: string }
let roomId: string

/** `ask me to pick a branch`: a question with options; `ask me`: one without. The turn goes on with the answer. */
const asking = async ({ input }: Begun): Promise<Played> => {
  const [asked, pick] = /ask me( to pick a branch)?/.exec(input) ?? []
  if (asked === undefined) return { text: 'Done.' }
  const question = pick
    ? { question: 'Which branch should I use?', options: ['main', 'develop'] }
    : { question: 'What is the project called?' }
  return {
    calls: [['ask_person', question]],
    say: ([answer]) =>
      `Thanks, going with ${(JSON.parse(answer!) as { content: string }).content}.`,
  }
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'score-questions-'))
  db = openDatabase(join(dir, 'score.db'))
  migrate(db, fileURLToPath(new URL('../../migrations/', import.meta.url)))
  scheduler = new FakeScheduler()
  const clock = () => scheduler.now()
  ingest = createIngest(db, { clock })
  ;({ port, engine } = scoreTeam({
    db,
    ingest,
    scheduler,
    play: asking,
  }))
  await port.start(ingest)
  app = awaitTurns(
    buildApp({
      config: loadConfig({ SCORE_MODE: 'fake' }),
      logger: false,
      db,
      ingest,
      port,
      clock,
    }),
    ingest,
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
  const created = await post('/api/rooms', {
    name: 'questions',
    leadAgentId: 'lead',
    members: ['lead', 'builder', 'reviewer', 'designer'],
  })
  roomId = RoomSchema.parse(created.json()).id
  onMentions(db, roomId)
})
afterEach(async () => {
  await port.stop()
  await app.close()
  await ingest.close()
  db.close()
  rmSync(dir, { recursive: true, force: true })
  vi.restoreAllMocks()
})
const post = (url: string, payload: object) => app.inject({ method: 'POST', url, headers, payload })
const send = (text: string) => post(`/api/rooms/${roomId}/messages`, { text })
async function advance(ms: number) {
  for (let i = 0; i < 10; i++) {
    await scheduler.advance(ms / 10)
    await ingest.flushListeners()
    await ingest.drain()
  }
}
const pending = async () =>
  AgentQuestionListSchema.parse(
    (await app.inject({ method: 'GET', url: `/api/questions?room=${roomId}`, headers })).json(),
  ).items
const messages = (): Message[] =>
  db.read((sqlite) =>
    sqlite
      .prepare('SELECT * FROM messages WHERE room_id = ? ORDER BY created_at, rowid')
      .all(roomId)
      .map(messageFromRow),
  )
const texts = () =>
  messages().flatMap((message) =>
    message.parts.flatMap((part) => (part.kind === 'text' ? [part.text] : [])),
  )

test('a question with options waits for the person, takes only an offered option, and the reply continues', async () => {
  expect((await send('@builder ask me to pick a branch')).statusCode).toBe(200)
  await advance(2000)
  const [question] = await pending()
  expect(question).toMatchObject({
    agentId: 'builder',
    roomId,
    question: 'Which branch should I use?',
    options: ['main', 'develop'],
    multiSelect: false,
    status: 'pending',
    delivery: 'none',
  })
  const bad = await post(`/api/questions/${question!.id}/answer`, { answer: 'release' })
  expect(bad.statusCode).toBe(400)
  const answered = await post(`/api/questions/${question!.id}/answer`, { answer: 'main' })
  expect(answered.statusCode).toBe(202)
  expect(answered.json()).toMatchObject({ delivery: 'delivering', status: 'pending' })
  const again = await post(`/api/questions/${question!.id}/answer`, { answer: 'develop' })
  expect(again.statusCode).toBe(409)
  await advance(4000)
  expect(await pending()).toEqual([])
  const final = (
    await app.inject({ method: 'GET', url: `/api/questions/${question!.id}`, headers })
  ).json()
  expect(final).toMatchObject({
    status: 'answered',
    answeredBy: 'you',
    delivery: 'applied',
    answer: 'main',
  })
  expect(texts().join(' ')).toContain('going with main')
})

test('a written answer reaches the agent', async () => {
  await send('@builder ask me')
  await advance(2000)
  const [free] = await pending()
  expect(free).toMatchObject({ options: [], multiSelect: false })
  expect((await post(`/api/questions/${free!.id}/answer`, { answer: ['x'] })).statusCode).toBe(400)
  expect(
    (await post(`/api/questions/${free!.id}/answer`, { answer: 'Northwind' })).statusCode,
  ).toBe(202)
  await advance(4000)
  expect(texts().join(' ')).toContain('going with Northwind')
})

test('a delivery that fails leaves the question pending for another answer; one the engine no longer waits for closes', async () => {
  await send('@builder ask me')
  await advance(2000)
  const [question] = await pending()
  vi.spyOn(engine, 'answerQuestion').mockRejectedValueOnce(new Error('gateway down'))
  await post(`/api/questions/${question!.id}/answer`, { answer: 'first' })
  await advance(100)
  expect((await pending())[0]).toMatchObject({
    status: 'pending',
    delivery: 'failed',
    answer: null,
  })
  vi.spyOn(engine, 'answerQuestion').mockResolvedValueOnce('not_pending')
  await post(`/api/questions/${question!.id}/answer`, { answer: 'second' })
  await advance(100)
  expect(await pending()).toEqual([])
})

test('stopping the run withdraws its question', async () => {
  await send('@builder ask me')
  await advance(2000)
  const [question] = await pending()
  await engine.stopRun({ agentId: 'builder', runId: question!.runId })
  await advance(2000)
  expect(await pending()).toEqual([])
  const final = (
    await app.inject({ method: 'GET', url: `/api/questions/${question!.id}`, headers })
  ).json()
  expect(final).toMatchObject({ status: 'withdrawn' })
})

test('a delivery that fails after the run ended closes the question instead of stranding it', async () => {
  await send('@builder ask me')
  await advance(2000)
  const [question] = await pending()
  let fail: (error: Error) => void = () => {}
  vi.spyOn(engine, 'answerQuestion').mockImplementationOnce(
    () => new Promise((_, reject) => (fail = reject)),
  )
  await post(`/api/questions/${question!.id}/answer`, { answer: 'late' })
  await engine.stopRun({ agentId: 'builder', runId: question!.runId })
  await advance(2000)
  // Still delivering: the run's close leaves it to the delivery.
  expect((await pending())[0]).toMatchObject({ delivery: 'delivering' })
  fail(new Error('gateway down'))
  await advance(100)
  expect(await pending()).toEqual([])
  const final = (
    await app.inject({ method: 'GET', url: `/api/questions/${question!.id}`, headers })
  ).json()
  expect(final).toMatchObject({ status: 'withdrawn', delivery: 'failed', answer: null })
})

test('NEW-3: the write that ends an answer is tried again until it goes through', async () => {
  expect((await send('@builder ask me to pick a branch')).statusCode).toBe(200)
  await advance(2000)
  const [question] = await pending()
  const submit = ingest.submit.bind(ingest)
  let failures = 0
  let writes = 0
  vi.spyOn(ingest, 'submit').mockImplementation((observation) => {
    // The first is the answer itself; the next two are its end.
    if (observation.source === 'questions' && ++writes > 1 && failures < 2) {
      failures += 1
      return Promise.reject(new Error('disk full'))
    }
    return submit(observation)
  })
  expect((await post(`/api/questions/${question!.id}/answer`, { answer: 'main' })).statusCode).toBe(202) // prettier-ignore
  const row = () =>
    db.sqlite.prepare('SELECT status, delivery FROM agent_questions').get() as object
  await vi.waitFor(() => expect(row()).toEqual({ status: 'answered', delivery: 'applied' }), 5000)
  expect(failures).toBe(2)
})
