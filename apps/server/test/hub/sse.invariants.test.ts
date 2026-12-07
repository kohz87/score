import type { FastifyInstance } from 'fastify'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { buildApp } from '../../src/app.ts'
import { loadConfig } from '../../src/config.ts'
import { getEpoch, migrate, openDatabase, type ScoreDb } from '../../src/db/index.ts'
import { createIngest, type Observation } from '../../src/hub/ingest.ts'
import { readStream } from './sse-helpers.ts'

let dir: string
let db: ScoreDb
let ingest: ReturnType<typeof createIngest>
let app: FastifyInstance
const controllers: AbortController[] = []

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'score-sse-inv-'))
  db = openDatabase(join(dir, 'score.db'))
  migrate(db, fileURLToPath(new URL('../../migrations/', import.meta.url)))
  ingest = createIngest(db)
})
afterEach(async () => {
  for (const controller of controllers.splice(0)) controller.abort()
  await app?.close()
  await ingest.close()
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

const observation = (identity: string): Observation => ({
  source: 'score',
  identity,
  apply: () => [{ type: 'message.completed', data: { roomId: 'room', messageId: identity } }],
})

const LOG_SIZE = 6

// PROPERTY-TESTED over every cursor 0..LOG_SIZE of a six-event log, by both resume routes (not a proof for all logs).
test('resuming from any cursor delivers exactly the later events, once each and in order, then the next live event', async () => {
  for (let i = 1; i <= LOG_SIZE; i++) await ingest.submit(observation(`seed-${i}`))
  app = buildApp({
    config: loadConfig({}),
    logger: false,
    db,
    ingest,
    getEpoch: () => getEpoch(db),
  })
  await app.ready()
  let live = 0
  for (const route of ['since', 'last-event-id'] as const) {
    for (let cursor = 0; cursor <= LOG_SIZE; cursor++) {
      const controller = new AbortController()
      controllers.push(controller)
      const head = LOG_SIZE + live
      const epoch = getEpoch(db)
      const stream =
        route === 'since'
          ? await readStream(app, `/api/stream?since=${cursor}&epoch=${epoch}`, controller.signal)
          : await readStream(app, `/api/stream?epoch=${epoch}`, controller.signal, {
              'last-event-id': String(cursor),
            })
      const expected = Array.from({ length: head - cursor }, (_, index) => cursor + index + 1)
      await vi.waitFor(() => expect(stream.seqs).toEqual(expected), { timeout: 5000, interval: 2 })
      live += 1
      await ingest.submit(observation(`live-${route}-${cursor}`))
      await vi.waitFor(() => expect(stream.seqs).toEqual([...expected, head + 1]), {
        timeout: 5000,
        interval: 2,
      })
      expect(new Set(stream.seqs).size).toBe(stream.seqs.length)
      expect(stream.failure).toBeUndefined()
      controller.abort()
    }
  }
})
