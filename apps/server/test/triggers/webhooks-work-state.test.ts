import { expect, test } from 'vitest'
import { TRIGGER_LIMITS } from '@score/contract'
import { signWebhook } from '../../src/domain/triggers/signature.ts'
import {
  createWebhookTestHelpers,
  db,
  headers,
  ingest,
  setupWebhooksTest,
  ticket,
  TRIGGER,
  type WebhooksTestState,
} from './webhooks-helpers.ts'

// RT.U3-16 (c): an app asks how its own work is doing, `GET /hooks/<trigger>/work/<jobId or queueId>`.

const state = {} as WebhooksTestState
const { call } = createWebhookTestHelpers(state)
setupWebhooksTest(state)

const body = (id: string) => JSON.stringify({ ticket: { ...ticket.ticket, id } })
type Over = { signed?: string; at?: number; method?: 'GET' | 'POST' | 'HEAD' }
function ask(trigger: string, secret: string, id: string, over: Over = {}) {
  const path = `/hooks/${trigger}/work/${id}`
  const at = over.at ?? Math.floor(state.now / 1000)
  return state.app.inject({
    method: over.method ?? 'GET',
    url: path,
    headers: {
      'webhook-id': 'ask',
      'webhook-timestamp': String(at),
      'webhook-signature': signWebhook(secret, 'ask', at, over.signed ?? `GET ${path}`),
    },
  })
}
let count = 0
async function made() {
  // Of another name each time: the same request again is answered with the same trigger.
  const made = await state.app.inject({
    ...{ method: 'POST', url: '/api/triggers', headers },
    payload: { ...TRIGGER, name: `Portal ${(count += 1)}` },
  })
  const { trigger, secret } = made.json() as { trigger: { id: string }; secret: string }
  return { id: trigger.id, secret, how: (id: string) => ask(trigger.id, secret, id) }
}
const end = (jobId: string) =>
  state.app.inject({ method: 'POST', url: `/api/jobs/${jobId}/end`, headers, payload: {} })
const settle = async () => {
  await ingest.flushListeners()
  await ingest.drain()
}

test('queued, working, waiting, ended: by either id, and with nothing about the work', async () => {
  const { id, secret, how } = await made()
  const jobId = (await call(id, secret, body('A'), { webhookId: 'a' })).json().jobId as string
  const queueId = (await call(id, secret, body('B'), { webhookId: 'b' })).json().queueId as string
  const skipId = (await call(id, secret, body('C'), { webhookId: 'c' })).json().queueId as string
  const before = db.sqlite.prepare('SELECT max(seq) AS n FROM events').get()
  const first = await how(jobId)
  expect([first.statusCode, first.json()]).toEqual([200, { state: 'working' }])
  expect(first.headers['cache-control']).toBe('no-store')
  expect((await how(queueId)).json()).toEqual({ state: 'queued' })
  // Asking starts and tells nothing.
  expect(db.sqlite.prepare('SELECT max(seq) AS n FROM events').get()).toEqual(before)
  // The agent answered: it is the person's turn now.
  db.sqlite.prepare("UPDATE message_runs SET state = 'completed' WHERE job_id = ?").run(jobId)
  expect((await how(jobId)).json()).toEqual({ state: 'waiting' })
  await end(jobId)
  await settle()
  expect((await how(jobId)).json()).toEqual({ state: 'ended' })
  // The one that waited is a job now, and its first id still tells about it.
  expect((await how(queueId)).json()).toEqual({ state: 'working' })
  const roomId = String(db.sqlite.prepare('SELECT room_id FROM room_queue').get()!['room_id'])
  await state.app.inject({ method: 'DELETE', url: `/api/rooms/${roomId}/queue/${skipId}`, headers })
  expect((await how(skipId)).json()).toEqual({ state: 'ended' })
})

test('work that is over stays “ended” when its team is gone and the trigger goes to somebody else', async () => {
  const { id, secret, how } = await made()
  const jobId = (await call(id, secret, body('A'))).json().jobId as string
  await end(jobId)
  db.sqlite.exec("UPDATE rooms SET archived = 1 WHERE role = 'team'")
  expect((await how(jobId)).json()).toEqual({ state: 'ended' })
  db.sqlite.prepare("UPDATE triggers SET agent_id = 'builder' WHERE id = ?").run(id)
  expect((await how(jobId)).json()).toEqual({ state: 'ended' })
})

test('work of another trigger, a deleted job and work that never was get the same answer', async () => {
  const mine = await made()
  const other = await made()
  const jobId = (await call(other.id, other.secret, body('A'))).json().jobId as string
  const queueId = (await call(other.id, other.secret, body('B'), { webhookId: 'b' })).json()
    .queueId as string
  const own = db.sqlite.prepare('SELECT id FROM jobs WHERE source IS NULL').get()
  const answers = [
    await mine.how(jobId),
    await mine.how(queueId),
    await mine.how('job_never'),
    await mine.how('never.was'),
    ...(own ? [await mine.how(String(own['id']))] : []),
  ]
  db.sqlite.prepare('UPDATE jobs SET deleted_at = ? WHERE id = ?').run('2026-10-24', jobId)
  answers.push(await other.how(jobId))
  for (const answer of answers) {
    expect(answer.statusCode).toBe(404)
    expect(answer.body).toBe(answers[0]!.body)
  }
})

test('only the trigger’s own signature over this very question lets one in, and only by GET', async () => {
  const mine = await made()
  const other = await made()
  const jobId = (await call(mine.id, mine.secret, body('A'))).json().jobId as string
  const path = `/hooks/${mine.id}/work/${jobId}`
  for (const [secret, over] of [
    [other.secret, {}],
    [mine.secret, { signed: '' }],
    [mine.secret, { signed: `GET ${path}x` }],
    [mine.secret, { signed: `POST ${path}` }],
    [mine.secret, { at: Math.floor(state.now / 1000) - 301 }],
  ] as [string, Over][])
    expect((await ask(mine.id, secret, jobId, over)).statusCode, JSON.stringify(over)).toBe(401)
  for (const method of ['POST', 'HEAD'] as const)
    expect((await ask(mine.id, mine.secret, jobId, { method })).statusCode).toBe(404)
  // A question's signature is no call: the two never sign the same text.
  await state.app.inject({ method: 'DELETE', url: `/api/triggers/${mine.id}`, headers })
  expect((await mine.how(jobId)).statusCode).toBe(410)
})

test('60 questions a minute, counted apart from the calls', async () => {
  const { id, secret, how } = await made()
  const jobId = (await call(id, secret, body('A'))).json().jobId as string
  expect(TRIGGER_LIMITS.asksPerMinute).toBe(60)
  // One of the app's pages asks for 25 at once.
  const page = await Promise.all(Array.from({ length: 25 }, () => how(jobId)))
  expect(page.every((answer) => answer.statusCode === 200)).toBe(true)
  for (let i = 25; i < 60; i += 1) expect((await how(jobId)).statusCode).toBe(200)
  expect((await how(jobId)).json().error.code).toBe('rate_limited')
  // Calls still come in, and calls that are used up leave the questions alone.
  expect((await call(id, secret, body('B'), { webhookId: 'b' })).statusCode).toBe(202)
  state.now += 61_000
  for (let i = 0; i < 60; i += 1) await call(id, secret, body('B'), { webhookId: 'b' })
  expect((await call(id, secret, body('B'), { webhookId: 'b' })).statusCode).toBe(429)
  expect((await how(jobId)).statusCode).toBe(200)
})
