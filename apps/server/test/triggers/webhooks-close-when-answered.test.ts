import { expect, test } from 'vitest'
import {
  headers,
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
const { create } = createWebhookTestHelpers(testState)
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
