import { RoomSchema } from '@score/contract'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { buildApp } from '../../src/app.ts'
import { loadConfig } from '../../src/config.ts'
import { migrate, openDatabase, type ScoreDb } from '../../src/db/index.ts'
import { ensureTeamRoom } from '../../src/domain/team-room.ts'
import { createIngest, type Ingest } from '../../src/hub/ingest.ts'
import { FakeScheduler } from '../helpers/fake-scheduler.ts'
import type { EnginePort } from '../../src/engines/registry.ts'
import { scoreTeam } from '../helpers/score-team.ts'

// Fixed-bugs-5 (3.6.0 review, b1bccd04): deleting a team clears every table that keeps rows per job, including the
// coding runs' pending terminal results (they were left behind before).

let dir: string
let db: ScoreDb
let ingest: Ingest
let port: EnginePort
let scheduler: FakeScheduler
let app: ReturnType<typeof buildApp>
let headers: { 'x-score-client': string; cookie: string }
let keys = 0

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'score-team-rooms-'))
  db = openDatabase(join(dir, 'score.db'))
  migrate(db, fileURLToPath(new URL('../../migrations/', import.meta.url)))
  scheduler = new FakeScheduler()
  const clock = () => scheduler.now()
  ingest = createIngest(db, { clock })
  port = scoreTeam({ db, ingest, scheduler }).port
  await port.start(ingest)
  app = buildApp({
    config: loadConfig({ SCORE_MODE: 'fake' }),
    logger: false,
    db,
    ingest,
    port,
    clock,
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
  await ingest.submit({
    source: 'test',
    identity: 'team-room',
    apply: ({ sqlite, now }) =>
      ensureTeamRoom(sqlite, ['lead', 'builder', 'reviewer', 'designer'], now),
  })
})
afterEach(async () => {
  await port.stop()
  await app.close()
  await ingest.close()
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

const call = (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: object) =>
  app.inject({
    method,
    url,
    headers: { ...headers, ...(method === 'GET' ? {} : { 'idempotency-key': `k${++keys}` }) },
    ...(payload ? { payload } : {}),
  })

test('deleting a team removes its jobs’ pending coding terminals and leaves other jobs’ alone', async () => {
  const create = async (name: string) => {
    const made = await call('POST', '/api/team-rooms', {
      name,
      members: ['builder'],
      leadAgentId: 'builder',
    })
    expect(made.statusCode, made.body).toBe(201)
    const team = RoomSchema.parse(made.json())
    const job = db.sqlite.prepare('SELECT id FROM jobs WHERE room_id = ?').get(team.id) as {
      id: string
    }
    return { team, job }
  }
  const doomed = await create('Doomed')
  const kept = await create('Kept')
  const insert = db.sqlite.prepare(
    "INSERT INTO coding_pending_terminals (run_id, agent_id, job_id, usage, info, created_at) VALUES (?, 'builder', ?, NULL, '{}', '2026-10-26T10:00:00.000Z')",
  )
  insert.run('cr_doomed', doomed.job.id)
  insert.run('cr_kept', kept.job.id)
  const deleted = await call('DELETE', `/api/rooms/${doomed.team.id}`, { confirm: 'Doomed' })
  expect(deleted.statusCode, deleted.body).toBe(204)
  const left = db.sqlite.prepare('SELECT run_id FROM coding_pending_terminals').all()
  expect(left).toEqual([{ run_id: 'cr_kept' }])
})
