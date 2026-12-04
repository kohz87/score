import { expect, test } from 'vitest'
import {
  db,
  headers,
  ingest,
  scheduler,
  ticket,
  TRIGGER,
  createWebhookTestHelpers,
  setupWebhooksTest,
  type WebhooksTestState,
} from './webhooks-helpers.ts'

// 3.39.0 (decision 187): "Close the job when the lead has answered" is a trigger setting, off unless asked for.

let app: WebhooksTestState['app']
let now: WebhooksTestState['now']
const testState: WebhooksTestState = {
  get app() {
    return app
  },
  set app(value) {
    app = value
  },
  get now() {
    return now
  },
  set now(value) {
    now = value
  },
}
const { create, call, jobs } = createWebhookTestHelpers(testState)
setupWebhooksTest(testState)

test('a trigger is created with the setting off, and it can be switched on and off again', async () => {
  const { trigger } = await create()
  expect(trigger).toMatchObject({ closeWhenAnswered: false })
  const on = await app.inject({
    method: 'PATCH',
    url: `/api/triggers/${trigger.id}`,
    headers: { ...headers, 'idempotency-key': 'on' },
    payload: { closeWhenAnswered: true },
  })
  expect(on.statusCode, on.body).toBe(200)
  expect(on.json()).toMatchObject({ closeWhenAnswered: true, name: TRIGGER.name })
  const listed = await app.inject({ method: 'GET', url: '/api/triggers', headers })
  expect(listed.json().items[0]).toMatchObject({ closeWhenAnswered: true })
  const off = await app.inject({
    method: 'PATCH',
    url: `/api/triggers/${trigger.id}`,
    headers: { ...headers, 'idempotency-key': 'off' },
    payload: { closeWhenAnswered: false },
  })
  expect(off.json()).toMatchObject({ closeWhenAnswered: false })
})

test('a trigger can be created with the setting on; a non-boolean is refused', async () => {
  const made = await app.inject({
    method: 'POST',
    url: '/api/triggers',
    headers,
    payload: { ...TRIGGER, name: 'Ask', closeWhenAnswered: true },
  })
  expect(made.statusCode, made.body).toBe(201)
  expect(made.json().trigger).toMatchObject({ closeWhenAnswered: true })
  const bad = await app.inject({
    method: 'POST',
    url: '/api/triggers',
    headers,
    payload: { ...TRIGGER, name: 'Ask 2', closeWhenAnswered: 'yes' },
  })
  expect(bad.statusCode).toBe(400)
})

test('once the lead has answered, the job closes and the next queued call starts on its own', async () => {
  const { trigger, secret } = await create()
  await app.inject({
    method: 'PATCH',
    url: `/api/triggers/${trigger.id}`,
    headers: { ...headers, 'idempotency-key': 'on' },
    payload: { closeWhenAnswered: true },
  })
  const body = (id: string) => JSON.stringify({ ticket: { ...ticket.ticket, id } })
  expect((await call(trigger.id, secret, body('Q-1'), { webhookId: 'a' })).statusCode).toBe(200)
  expect((await call(trigger.id, secret, body('Q-2'), { webhookId: 'b' })).statusCode).toBe(202)
  const state = (id: string) =>
    (db.sqlite.prepare('SELECT state FROM jobs WHERE id = ?').get(id) as { state: string }).state
  for (let i = 0; i < 20 && jobs().length < 2; i++) {
    await scheduler.advance(5_000)
    await ingest.flushListeners()
    await ingest.drain()
  }
  const [first, second] = jobs()
  expect(state(first!.id)).toBe('closed')
  expect(second && JSON.parse(second.source).ref).toBe('Q-2')
  const queued = db.sqlite.prepare('SELECT COUNT(*) AS n FROM room_queue').get() as { n: number }
  expect(queued.n).toBe(0)
})

test('an update that leaves the setting out keeps it', async () => {
  const { trigger } = await create()
  await app.inject({
    method: 'PATCH',
    url: `/api/triggers/${trigger.id}`,
    headers: { ...headers, 'idempotency-key': 'on' },
    payload: { closeWhenAnswered: true },
  })
  const renamed = await app.inject({
    method: 'PATCH',
    url: `/api/triggers/${trigger.id}`,
    headers: { ...headers, 'idempotency-key': 'rename' },
    payload: { name: 'Renamed' },
  })
  expect(renamed.json()).toMatchObject({ name: 'Renamed', closeWhenAnswered: true })
})
