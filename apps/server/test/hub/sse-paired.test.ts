// RT.U1-30 (bug U2-1g): the event stream carries what people and agents write, texts of boards too. Only a paired browser
// gets it, on this computer as over the network; an unpaired one learns that it has to pair and nothing else.
import fc from 'fast-check'
import type { FastifyInstance } from 'fastify'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { buildApp } from '../../src/app.ts'
import { SESSION_MAX_AGE } from '../../src/auth/cookies.ts'
import { loadConfig } from '../../src/config.ts'
import { getEpoch, migrate, openDatabase, type ScoreDb } from '../../src/db/index.ts'
import { createIngest, type Ingest } from '../../src/hub/ingest.ts'
import { pairedCookie, readStream } from './sse-helpers.ts'

const SECRET = 'the budget on the board'
let dir: string
let db: ScoreDb
let ingest: Ingest
let app: FastifyInstance
let now: number
const aborts: AbortController[] = []

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'score-sse-paired-'))
  db = openDatabase(join(dir, 'score.db'))
  migrate(db, fileURLToPath(new URL('../../migrations/', import.meta.url)))
  now = Date.parse('2026-12-23T08:00:00.000Z')
  ingest = createIngest(db, { clock: () => now })
  app = buildApp({
    config: loadConfig({}),
    logger: false,
    db,
    ingest,
    clock: () => now,
    getEpoch: () => getEpoch(db),
  })
  await app.ready()
  await write('one')
})

afterEach(async () => {
  vi.useRealTimers()
  for (const abort of aborts.splice(0)) abort.abort()
  await app.close()
  await ingest.close()
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

const write = (identity: string) =>
  ingest.submit({
    source: 'score',
    identity,
    apply: () => [
      { type: 'message.delta', data: { roomId: 'room', messageId: identity, append: SECRET } },
    ],
  })

/** Reads the stream as long as it lasts, for at most a moment: a refused one ends at once. */
async function read(query: string, headers: Record<string, string>) {
  const abort = new AbortController()
  aborts.push(abort)
  const response = await app.inject({
    url: `/api/stream${query}`,
    headers,
    signal: abort.signal,
    payloadAsStream: true,
  })
  let body = ''
  const timer = setTimeout(() => abort.abort(), 500)
  try {
    for await (const part of response.stream()) body += String(part)
  } catch {
    // Cut off after the moment above: this browser was given a stream that goes on.
  }
  clearTimeout(timer)
  return { status: response.statusCode, body }
}

test('an unpaired browser on this computer gets no event, only the word that it has to pair', async () => {
  const { status, body } = await read(`?since=0&epoch=${getEpoch(db)}`, {})
  expect(body).not.toContain(SECRET)
  expect(status).toBe(401)
  expect(Object.keys(JSON.parse(body))).toEqual(['error'])
  expect(JSON.parse(body).error.code).toBe('not_paired')
})

test('no made-up cookie, place in the log or header opens the stream', async () => {
  const text = fc.stringMatching(/^[A-Za-z0-9_=;. -]{0,60}$/)
  await fc.assert(
    fc.asyncProperty(
      fc.oneof(
        text,
        text.map((value) => `score_session=${value}`),
        fc.stringMatching(/^[A-Za-z0-9_-]{43}$/).map((value) => `score_session=${value}`),
      ),
      fc.constantFrom('', '?since=0', `?since=0&epoch=${getEpoch(db)}`, '?since=-1', '?since=99'),
      fc.option(fc.constantFrom('0', '1', 'x'), { nil: undefined }),
      async (cookie, query, last) => {
        const { status, body } = await read(query, {
          cookie,
          ...(last === undefined ? {} : { 'last-event-id': last }),
        })
        expect(status).toBe(401)
        expect(body).not.toContain(SECRET)
        expect(body).not.toContain(getEpoch(db))
        expect(body).not.toContain('headSeq')
      },
    ),
    { numRuns: 100 },
  )
})

test('a paired browser gets it, and signing out ends the stream it has open', async () => {
  const cookie = pairedCookie(app)
  const abort = new AbortController()
  aborts.push(abort)
  const url = `/api/stream?since=0&epoch=${getEpoch(db)}`
  const stream = await readStream(app, url, abort.signal, { cookie })
  await vi.waitFor(() => expect(stream.seqs).toEqual([1]))
  await app.inject({
    method: 'DELETE',
    url: '/api/session',
    headers: { cookie, 'x-score-client': 'web' },
  })
  await vi.waitFor(() => expect(stream.ended).toBe(true))
  await write('two')
  expect(stream.seqs).toEqual([1])
  expect((await read('', { cookie })).status).toBe(401)
})

test('a stream left open ends within an hour of the end of its pairing', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  const abort = new AbortController()
  aborts.push(abort)
  const stream = await readStream(app, '/api/stream', abort.signal, { cookie: pairedCookie(app) })
  await vi.advanceTimersByTimeAsync(60 * 60 * 1000)
  expect(stream.ended).toBe(false)
  now += SESSION_MAX_AGE * 1000 + 1
  await vi.advanceTimersByTimeAsync(60 * 60 * 1000)
  vi.useRealTimers()
  await vi.waitFor(() => expect(stream.ended).toBe(true))
})
