import fc from 'fast-check'
import { expect, test } from 'vitest'
import {
  TRIGGER,
  headers,
  createWebhookTestHelpers,
  setupWebhooksTest,
  type WebhooksTestState,
} from './webhooks-helpers.ts'

// 11.1d Sonnet security review (2026-10-24): the webhook-id is 1 to 128 printable characters (it is stored for 24 hours
// as the idempotency key); answers that carry a signing secret are never cached; the trigger list is for paired browsers.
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

const printable = fc.stringMatching(/^[\x21-\x7e]+$/)

test('a webhook-id longer than 128 characters, or with a space in it, is refused before anything is queued', async () => {
  const { trigger, secret } = await create()
  const tooLong = fc.sample(
    fc.integer({ min: 129, max: 400 }).map((n) => 'a'.repeat(n)),
    { numRuns: 4 },
  )
  const spaced = fc.sample(
    fc.tuple(printable, printable).map(([a, b]) => `${a.slice(0, 20)} ${b.slice(0, 20)}`),
    { numRuns: 4 },
  )
  for (const webhookId of [...tooLong, ...spaced]) {
    const answer = await call(trigger.id, secret, '{}', { webhookId })
    expect(answer.statusCode, webhookId).toBe(401)
    expect(answer.json().error.code).toBe('missing_headers')
  }
  expect(jobs()).toHaveLength(0)
})

test('any printable webhook-id of 1 to 128 characters is a valid call id', async () => {
  const { trigger, secret } = await create()
  // The index keeps the ids distinct (a repeated id would be an idempotent replay, not a new call).
  const ids = fc.sample(printable, { numRuns: 6 }).map((s, i) => `${i}${s}`.slice(0, 128))
  ids.push('x'.repeat(128))
  // 200 starts a job, 202 queues it behind the trigger's open-jobs limit; either way the id was accepted.
  for (const webhookId of ids)
    expect([200, 202], webhookId).toContain(
      (await call(trigger.id, secret, '{}', { webhookId })).statusCode,
    )
})

test('answers that carry a signing secret are never cached', async () => {
  const made = await app.inject({ method: 'POST', url: '/api/triggers', headers, payload: TRIGGER })
  expect(made.statusCode).toBe(201)
  expect(made.headers['cache-control']).toBe('no-store')
  const id = made.json().trigger.id as string
  const shown = await app.inject({ method: 'GET', url: `/api/triggers/${id}/secret`, headers })
  expect(shown.statusCode).toBe(200)
  expect(shown.headers['cache-control']).toBe('no-store')
  const rotated = await app.inject({ method: 'POST', url: `/api/triggers/${id}/rotate`, headers })
  expect(rotated.statusCode).toBe(200)
  expect(rotated.headers['cache-control']).toBe('no-store')
})

test('the trigger list, and the secret, answer only a paired browser', async () => {
  const { trigger } = await create()
  const unpaired = { 'x-score-client': 'web' }
  expect(
    (await app.inject({ method: 'GET', url: '/api/triggers', headers: unpaired })).statusCode,
  ).toBe(401)
  expect(
    (
      await app.inject({
        method: 'GET',
        url: `/api/triggers/${trigger.id}/secret`,
        headers: unpaired,
      })
    ).statusCode,
  ).toBe(401)
  expect((await app.inject({ method: 'GET', url: '/api/triggers', headers })).statusCode).toBe(200)
})
