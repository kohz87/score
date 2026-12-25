// EG.5: e75f33a8 (3.14.4) the accept route's receipt never holds a plain hash of a body that may carry the password.
import { createHash } from 'node:crypto'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { HermesCheckSchema } from '@score/contract'
import { buildApp } from '../../../src/app.ts'
import { loadConfig } from '../../../src/config.ts'
import { FakePort } from '../../../src/hermes/fake/fake-port.ts'
import { setup } from '../live/gateway/helpers.ts'

let env: ReturnType<typeof setup>
let app: ReturnType<typeof buildApp>
let port: FakePort
let headers: { 'x-score-client': string; cookie: string }
beforeEach(async () => {
  env = setup()
  port = new FakePort(1, { db: env.db }, false)
  await port.start(env.ingest)
  app = buildApp({
    config: loadConfig({ SCORE_MODE: 'fake' }),
    logger: false,
    port,
    db: env.db,
    ingest: env.ingest,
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
})
afterEach(async () => {
  await app.close()
  await port.stop()
  await env.ingest.close()
})

test('the accept route stores a keyed receipt, not a plain sha256 of its body', async () => {
  const check = HermesCheckSchema.parse(
    (await app.inject({ method: 'POST', url: '/api/settings/hermes/check', headers })).json(),
  )
  const accept = (key: string) =>
    app.inject({
      method: 'POST',
      url: '/api/settings/hermes/accept',
      headers: { ...headers, 'idempotency-key': key },
      payload: { hash: check.hash },
    })
  expect((await accept('accept-1')).statusCode).toBe(200)
  const row = env.db.sqlite
    .prepare('SELECT body_sha256 FROM request_receipts WHERE key = ?')
    .get('accept-1') as { body_sha256: string }
  // The route's canonical form of {method, query, body}: a plain hash of it would let a stored receipt confirm a guess.
  const plain = createHash('sha256')
    .update(`{"body":{"hash":${JSON.stringify(check.hash)}},"method":"POST","query":{}}`)
    .digest('hex')
  expect(row.body_sha256).toMatch(/^[0-9a-f]{64}$/)
  expect(row.body_sha256).not.toBe(plain)
  // The same key and body is still a replay.
  expect((await accept('accept-1')).statusCode).toBe(200)
})
