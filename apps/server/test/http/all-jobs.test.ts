import {
  AllJobsResponseSchema,
  ChatEffortsResponseSchema,
  ChatModelsResponseSchema,
  type Job,
} from '@score/contract'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { buildApp } from '../../src/app.ts'
import { loadConfig } from '../../src/config.ts'
import { migrate, openDatabase, type ScoreDb } from '../../src/db/index.ts'
import { setChatEffort } from '../../src/domain/chat-efforts.ts'
import { setChatModel } from '../../src/domain/chat-models.ts'
import { listJobs } from '../../src/domain/exchanges/store.ts'
import { insertRoom } from '../../src/domain/rooms.ts'
import { createIngest, type Ingest } from '../../src/hub/ingest.ts'
import { headSeq } from '../../src/hub/snapshot.ts'

// NEW LW-s-27: the list of chats and the bell read all rooms at once instead of one request for each.
const T = '2026-11-01T09:00:00.000Z'
let dir: string
let db: ScoreDb
let ingest: Ingest
let app: ReturnType<typeof buildApp>
let cookie: string

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'score-all-jobs-'))
  db = openDatabase(join(dir, 'score.db'))
  migrate(db, fileURLToPath(new URL('../../migrations/', import.meta.url)))
  ingest = createIngest(db)
  app = buildApp({ config: loadConfig({ SCORE_MODE: 'fake' }), logger: false, db, ingest })
  const paired = await app.inject({
    method: 'POST',
    url: '/api/session/pair',
    headers: { 'x-score-client': 'web' },
    payload: { token: app.pairing.createToken() },
  })
  cookie = paired.headers['set-cookie']!.toString().split(';')[0]!
})
afterEach(async () => {
  await app.close()
  await ingest.close()
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

const get = async (path: string) => {
  const reply = await app.inject({ url: `/api/${path}`, headers: { cookie } })
  expect(reply.statusCode).toBe(200)
  return reply.json() as unknown
}
function room(id: string, over: Partial<Parameters<typeof insertRoom>[1]> = {}) {
  db.tx((sqlite) =>
    insertRoom(
      sqlite,
      { id, name: id, kind: 'room', leadAgentId: 'builder', members: ['builder'], ...over },
      T,
    ),
  )
}
const change = (sql: string, ...values: string[]) =>
  db.tx((sqlite) => sqlite.prepare(sql).run(...values))
function job(id: string, roomId: string, state = 'open') {
  change(
    `INSERT INTO jobs (id, room_id, title, session_scheme, is_default, created_at, updated_at, state)
     VALUES (?, ?, 'Topic', 'job', 0, ?, ?, ?)`,
    ...[id, roomId, T, T, state],
  )
}

test('the jobs of all rooms are those that each room answers, without deleted ones and rooms of runs', async () => {
  room('dm', { kind: 'direct' })
  room('team', { role: 'team' })
  room('plain')
  room('old', { importedFrom: { agentId: 'builder', sessionId: 's', source: 'cli', label: 'x' } })
  room('run', { routing: 'mentions' })
  job('closed-one', 'team', 'closed')
  job('gone', 'team')
  change("UPDATE jobs SET deleted_at = ? WHERE id = 'gone'", T)
  const all = AllJobsResponseSchema.parse(await get('jobs'))
  expect(all.rooms).toEqual(['dm', 'old', 'plain', 'team'])
  for (const id of all.rooms)
    expect(
      all.items.filter((item) => item.roomId === id),
      id,
    ).toEqual(db.read((sqlite) => listJobs(sqlite, id, { closed: true })))
  const ids = all.items.map((item: Job) => item.id)
  expect(ids).toContain('closed-one')
  expect(ids).not.toContain('gone')
  expect(all.items.some((item) => item.roomId === 'run')).toBe(false)
})

test('many jobs are read in parts, with the stream position of the start', async () => {
  room('team', { role: 'team' })
  for (let n = 0; n < 250; n += 1) job(`job-${n}`, 'team')
  const read = vi.spyOn(db, 'read')
  // A job is made after the first part: it is not in the answer, and its event has a later number than the answer.
  const { read: whole } = Object.getPrototypeOf(db) as ScoreDb
  let calls = 0
  read.mockImplementation((fn) => {
    if (++calls === 3)
      change("INSERT INTO events (type, data, ts) VALUES ('job.upserted', '{}', ?)", T)
    return whole.call(db, fn) as never
  })
  const before = db.read(headSeq)
  calls = 0
  const all = AllJobsResponseSchema.parse(await get('jobs'))
  expect(calls).toBeGreaterThan(3)
  expect(all.asOfSeq).toBe(before)
  expect(db.read(headSeq)).toBe(before + 1)
  expect(new Set(all.items.map((item) => item.id)).size).toBe(251)
})

test('the efforts and models of all chats come at once, each with its room', async () => {
  room('a', { kind: 'direct' })
  room('b')
  db.tx((sqlite) => {
    setChatEffort(sqlite, 'a', 'builder', 'high', T)
    setChatEffort(sqlite, 'b', 'builder', 'low', T)
    setChatModel(sqlite, 'b', 'builder', { model: 'm', provider: 'p', label: 'M' }, T)
  })
  const efforts = ChatEffortsResponseSchema.parse(await get('chat-efforts'))
  expect(efforts.items).toEqual([
    { roomId: 'a', agentId: 'builder', effort: 'high' },
    { roomId: 'b', agentId: 'builder', effort: 'low' },
  ])
  expect(ChatModelsResponseSchema.parse(await get('chat-models')).items).toEqual([
    { roomId: 'b', agentId: 'builder', model: 'm', provider: 'p', label: 'M' },
  ])
  expect(ChatEffortsResponseSchema.parse(await get('rooms/a/efforts')).items).toHaveLength(1)
})
