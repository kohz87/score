import { ChatResultsSchema } from '@score/contract'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { buildApp } from '../../src/app.ts'
import { loadConfig } from '../../src/config.ts'
import { createJob } from '../../src/domain/exchanges/store.ts'
import { setup } from '../helpers/test-db.ts'
import type { EnginePort } from '../../src/engines/registry.ts'
import { scoreTeam, setFolder } from '../helpers/score-team.ts'

// RT.U1-18: the files of a chat, and that an agent's folder stays behind pairing and its own rules.
let dir: string
let app: ReturnType<typeof buildApp>
let port: EnginePort
let env: ReturnType<typeof setup>

beforeEach(async () => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'score-chat-results-')))
  env = setup()
  port = scoreTeam({ db: env.db, ingest: env.ingest }).port
  for (const agent of ['builder', 'designer']) {
    fs.mkdirSync(path.join(dir, agent))
    fs.writeFileSync(path.join(dir, agent, 'own.md'), agent)
    setFolder(env.db, agent, path.join(dir, agent))
  }
  const config = loadConfig({ SCORE_MODE: 'fake', SCORE_HOME: path.join(dir, 'home') })
  app = buildApp({ config, logger: false, port, db: env.db, ingest: env.ingest })
  await app.ready()
})
afterEach(async () => {
  await app.close()
  await env.ingest.close()
  env.db.close()
  fs.rmSync(env.home, { recursive: true, force: true })
  fs.rmSync(dir, { recursive: true, force: true })
})

const at = '2026-12-23T08:00:00.000Z'
function room(id: string, files: string[]) {
  const sql = env.db.sqlite
  sql
    .prepare(
      `INSERT INTO rooms (id, name, kind, routing, members, created_at, updated_at) VALUES (?, ?, 'room', 'exchanges', '["builder"]', ?, ?)`,
    )
    .run(id, id, at, at)
  const job = createJob(sql, id, 'Notes', at, {}, { allowBusy: true }).job.id
  const parts = files.map((file) => ({ kind: 'workspace', agentId: 'builder', path: file }))
  sql
    .prepare(
      `INSERT INTO messages (id, room_id, job_id, author_kind, author_agent_id, "to", parts, refs, streaming, created_at, updated_at)
       VALUES (?, ?, ?, 'agent', 'builder', '[]', ?, '[]', 0, ?, ?)`,
    )
    .run(`m-${id}`, id, job, JSON.stringify(parts), at, at)
}
const get = (url: string) => app.inject({ method: 'GET', url })

test('a chat lists its own files; a path in another agent’s folder is counted, never named', async () => {
  room('one', [path.join(dir, 'builder/own.md'), path.join(dir, 'designer/own.md'), '.env'])
  room('two', ['other.md'])
  const response = await get('/api/rooms/one/results')
  const { jobs, nextCursor } = ChatResultsSchema.parse(response.json())
  expect(jobs.map((job) => [job.files.map((file) => file.key), job.outside])).toEqual([
    [['file:builder/own.md'], 1],
  ])
  expect(nextCursor).toBeNull()
  expect(response.body).not.toMatch(/designer|\.env|other\.md/)
})

test('a chat that isn’t there, a wrong limit and a cursor of another chat are refused', async () => {
  room('one', ['a.md'])
  expect((await get('/api/rooms/none/results')).statusCode).toBe(404)
  expect((await get('/api/rooms/one/results?limit=21')).statusCode).toBe(400)
  const cursor = Buffer.from(JSON.stringify({ roomId: 'two', at, id: 'x' })).toString('base64url')
  expect((await get(`/api/rooms/one/results?before=${cursor}`)).statusCode).toBe(400)
})

test('what the list names opens from the folder only for a paired browser, and never leads to a neighbour', async () => {
  room('one', ['own.md'])
  const file = '/api/agents/builder/workspace/file?path='
  expect((await get(`${file}own.md`)).statusCode).toBe(401)
  expect((await get('/api/agents/builder/workspace/tree')).statusCode).toBe(401)
  const paired = await app.inject({
    ...{ method: 'POST', url: '/api/session/pair', headers: { 'x-score-client': 'web' } },
    payload: { token: app.pairing.createToken() },
  })
  const cookie = paired.headers['set-cookie']!.toString().split(';')[0]!
  const read = (url: string) => app.inject({ method: 'GET', url, headers: { cookie } })
  expect((await read(`${file}own.md`)).body).toBe('builder')
  const across = await read(`${file}${encodeURIComponent('../designer/own.md')}`)
  expect(across.statusCode).toBeGreaterThanOrEqual(400)
  expect(across.body).not.toBe('designer')
})
