import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, afterEach, beforeEach, describe, expect, test } from 'vitest'
import { buildApp } from '../../../src/app.ts'
import { loadConfig } from '../../../src/config.ts'
import { openDatabase, migrate, type ScoreDb } from '../../../src/db/index.ts'
import { FakePort } from '../../../src/hermes/fake/fake-port.ts'
import { createIngest, type Ingest } from '../../../src/hub/ingest.ts'

const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'score-workspaces-')))
afterAll(() => fs.rmSync(base, { recursive: true, force: true }))

let app: ReturnType<typeof buildApp>
let port: FakePort
let db: ScoreDb
let ingest: Ingest
let cookie = ''
let dir = ''
let n = 0

beforeEach(async () => {
  dir = path.join(base, String(++n))
  fs.mkdirSync(path.join(dir, 'home'), { recursive: true })
  fs.mkdirSync(path.join(dir, 'work'))
  db = openDatabase(path.join(dir, 'score.db'))
  migrate(db, new URL('../../../migrations/', import.meta.url).pathname)
  ingest = createIngest(db)
  port = new FakePort(1, { db }, false)
  await port.start(ingest)
  app = buildApp({
    config: loadConfig({ SCORE_MODE: 'fake', SCORE_HOME: path.join(dir, 'home') }),
    logger: false,
    db,
    ingest,
    port,
  })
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
  await port.stop()
  await ingest.close()
  db.close()
  port.workspaceDispose()
})

const human = () => ({ 'x-score-client': 'web', cookie })
const call = (method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, payload?: object) =>
  app.inject({ method, url, headers: human(), ...(payload ? { payload } : {}) })
const folder = (name: string) => {
  const target = path.join(dir, 'work', name)
  fs.mkdirSync(target, { recursive: true })
  return target
}
const make = async (name: string, p = folder(name)) => {
  const response = await call('POST', '/api/workspaces', { name, path: p })
  expect(response.statusCode, response.body).toBe(201)
  return response.json() as { id: string; path: string; agentIds: string[]; roomIds: string[] }
}

describe('workspaces', () => {
  test('use-as-folder: only an assigned Hermes agent, only a local one', async () => {
    const one = await make('feed')
    const other = await make('notes')
    await call('PATCH', `/api/workspaces/${one.id}`, { agentIds: ['builder'] })
    const unassigned = await call('POST', `/api/workspaces/${one.id}/use-as-folder`, {
      agentId: 'lead',
    })
    expect(unassigned.statusCode).toBe(409)
    expect(
      (await call('POST', `/api/workspaces/${other.id}/use-as-folder`, { agentId: 'builder' }))
        .statusCode,
    ).toBe(409)
    const ok = await call('POST', `/api/workspaces/${one.id}/use-as-folder`, { agentId: 'builder' })
    expect(ok.statusCode, ok.body).toBe(200)
    expect(await port.readWorkspaceConfig('builder')).toMatchObject({ cwd: one.path })
    expect(
      (await call('POST', '/api/workspaces/missing/use-as-folder', { agentId: 'builder' }))
        .statusCode,
    ).toBe(404)
  })
})
