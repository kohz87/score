import fc from 'fast-check'
import Fastify from 'fastify'
import { expect, test } from 'vitest'
import { requestIdempotency } from '../../src/http/idempotency.ts'
import { HttpError } from '../../src/errors.ts'
import { migrate } from '../../src/db/index.ts'
import { migrationDir, open } from '../db-helpers.ts'

function appFor(clock = Date.now) {
  const db = open()
  migrate(db, migrationDir)
  const guard = requestIdempotency(db, clock)
  const app = Fastify()
  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof HttpError) return reply.code(error.status).send({ code: error.code })
    return reply.code(500).send({ code: 'unexpected' })
  })
  app.addHook('preHandler', guard.preHandler)
  app.addHook('onSend', guard.onSend)
  let calls = 0
  app.post('/api/thing', async (request) => ({ n: ++calls, query: request.query }))
  return { app, db, calls: () => calls }
}

let run = 0
const word = fc.stringMatching(/^[a-z]{1,8}$/)

// Audit 2026-10-08 (security-remote): receipts hashed only the body, so ?agent=builder replayed ?agent=reviewer.
test('the same key with another query is a conflict, never a replay (property)', async () => {
  await fc.assert(
    fc.asyncProperty(word, word, async (first, second) => {
      fc.pre(first !== second)
      const { app } = appFor()
      const headers = { 'idempotency-key': `key-${++run}` }
      const one = await app.inject({
        method: 'POST',
        url: `/api/thing?agent=${first}`,
        headers,
        payload: {},
      })
      expect(one.statusCode).toBe(200)
      const other = await app.inject({
        method: 'POST',
        url: `/api/thing?agent=${second}`,
        headers,
        payload: {},
      })
      expect(other.statusCode).toBe(409)
      const again = await app.inject({
        method: 'POST',
        url: `/api/thing?agent=${first}`,
        headers,
        payload: {},
      })
      expect(again.statusCode).toBe(200)
      expect(again.json()).toEqual(one.json())
      await app.close()
    }),
    { numRuns: 15 },
  )
})

test('a pending receipt never expires, however much time passes (property)', async () => {
  await fc.assert(
    fc.asyncProperty(fc.integer({ min: 25, max: 24 * 400 }), async (hours) => {
      const key = `key-p${++run}`
      let now = Date.parse('2026-10-09T00:00:00Z')
      const { app, db, calls } = appFor(() => now)
      db.sqlite
        .prepare(
          'INSERT INTO request_receipts (key, route, body_sha256, created_at) VALUES (?, ?, ?, ?)',
        )
        .run(key, '/api/thing', 'x', new Date(now).toISOString())
      now += hours * 3_600_000
      const res = await app.inject({
        method: 'POST',
        url: '/api/thing',
        headers: { 'idempotency-key': key },
        payload: {},
      })
      expect(res.statusCode).toBe(409)
      expect(calls()).toBe(0)
      await app.close()
    }),
    { numRuns: 10 },
  )
})
