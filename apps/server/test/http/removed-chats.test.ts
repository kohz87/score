import { RemovedChatsResponseSchema, type Job } from '@score/contract'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { buildApp } from '../../src/app.ts'
import { loadConfig } from '../../src/config.ts'
import { migrate, openDatabase, type ScoreDb } from '../../src/db/index.ts'
import { retireAgentFromRooms } from '../../src/domain/rooms.ts'
import { ensureTeamRoom } from '../../src/domain/team-room.ts'
import { createIngest } from '../../src/hub/ingest.ts'
import { FakeScheduler } from '../helpers/fake-scheduler.ts'
import type { EnginePort } from '../../src/engines/registry.ts'
import { scoreTeam } from '../helpers/score-team.ts'

let dir: string
let db: ScoreDb
let port: EnginePort
let app: ReturnType<typeof buildApp>
let headers: { 'x-score-client': string; cookie: string }
let chat: Job

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'score-removed-chats-'))
  db = openDatabase(join(dir, 'score.db'))
  migrate(db, fileURLToPath(new URL('../../migrations/', import.meta.url)))
  const scheduler = new FakeScheduler()
  const ingest = createIngest(db, { clock: () => scheduler.now() })
  port = scoreTeam({
    db,
    ingest,
    scheduler,
    reply: () => 'Working on it.',
  }).port
  await port.start(ingest)
  db.tx((sqlite) => ensureTeamRoom(sqlite, ['lead', 'builder'], new Date().toISOString()))
  app = buildApp({ config: loadConfig({ SCORE_MODE: 'fake' }), logger: false, db, ingest, port })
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
  const made = await app.inject({
    method: 'POST',
    url: '/api/agents/builder/chats',
    headers,
    payload: { title: 'The cursor bug' },
  })
  chat = made.json() as Job
})
afterEach(async () => {
  vi.restoreAllMocks()
  await app.close()
  await port.stop()
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

/** The builder leaves the team, the way the list of agents shows it. */
async function leave() {
  const agents = (await port.engines.listAgents()).filter((agent) => agent.id !== 'builder')
  vi.spyOn(port.engines, 'listAgents').mockResolvedValue(agents)
}
const removed = async () => {
  const response = await app.inject({ method: 'GET', url: '/api/removed-chats', headers })
  expect(response.statusCode).toBe(200)
  return RemovedChatsResponseSchema.parse(response.json()).items
}
const post = (payload: object) =>
  app.inject({
    method: 'POST',
    url: `/api/rooms/${chat.roomId}/messages`,
    headers,
    payload,
  })

test('the chats of an agent that left are listed for search and links, closed ones too', async () => {
  expect(await removed()).toEqual([])
  await app.inject({ method: 'POST', url: `/api/jobs/${chat.id}/close`, headers, payload: {} })
  await leave()
  const [item, ...rest] = await removed()
  expect(rest).toEqual([])
  expect(item).toMatchObject({ agentId: 'builder', room: { id: chat.roomId, kind: 'direct' } })
  expect(item!.name).not.toBe('')
  expect(item!.chats.map((one) => one.title)).toContain('The cursor bug')
  const rooms = (await app.inject({ method: 'GET', url: '/api/rooms', headers })).json() as {
    directs: { id: string }[]
  }
  expect(rooms.directs.map((room) => room.id)).not.toContain(chat.roomId)
})

test('nothing more is written in it, also not to somebody else', async () => {
  await leave()
  for (const to of [[], ['lead']]) {
    const response = await post({ text: 'Hello', to, jobId: chat.id })
    expect(response.statusCode).toBe(409)
    expect(response.json()).toMatchObject({ error: { code: 'conflict' } })
  }
  expect(
    db.sqlite.prepare('SELECT count(*) AS n FROM messages WHERE room_id = ?').get(chat.roomId),
  ).toEqual({ n: 0 })
})

// Removal also empties the room's owner and members, which the list of agents alone doesn't show.
test('after the removal itself the chat is still found, and stays closed', async () => {
  expect((await post({ text: 'Hello', jobId: chat.id })).statusCode).toBe(200)
  db.tx((sqlite) => void retireAgentFromRooms(sqlite, 'builder', new Date().toISOString()))
  await leave()
  // Its first turn says whose chat it was, also when it never got to answer.
  db.sqlite
    .prepare("DELETE FROM messages WHERE author_kind = 'agent' AND room_id = ?")
    .run(chat.roomId)
  const items = await removed()
  expect(items).toHaveLength(1)
  expect(items[0]).toMatchObject({ agentId: 'builder', room: { id: chat.roomId } })
  expect(items[0]!.chats.map((one) => one.id)).toContain(chat.id)
  for (const to of [[], ['lead']])
    expect((await post({ text: 'Again', to, jobId: chat.id })).statusCode).toBe(409)
})

test('while the agent is on the team its chat takes messages', async () => {
  expect((await post({ text: 'Hello', jobId: chat.id })).statusCode).toBe(200)
})
