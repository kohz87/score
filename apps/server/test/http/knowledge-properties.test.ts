import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { buildApp } from '../../src/app.ts'
import { loadConfig } from '../../src/config.ts'
import { reconcileAgents } from '../../src/domain/agents.ts'
import { migrate, openDatabase, type ScoreDb } from '../../src/db/index.ts'
import { createIngest, type Ingest } from '../../src/hub/ingest.ts'
import { KnowledgeVault } from '../../src/knowledge/vault.ts'
import { scoreTeam } from '../helpers/score-team.ts'

let dir: string
let app: ReturnType<typeof buildApp>
let db: ScoreDb
let ingest: Ingest
let vault: KnowledgeVault
let cookie = ''

beforeEach(async () => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'score-kn-http-')))
  db = openDatabase(path.join(dir, 'home', 'score.db'))
  migrate(db, new URL('../../migrations/', import.meta.url).pathname)
  ingest = createIngest(db)
  vault = new KnowledgeVault({
    vault: path.join(dir, 'vault'),
    db,
    seed: true,
    watch: false,
    emit: (change) =>
      ingest.submit({
        source: 'knowledge',
        identity: randomUUID(),
        apply: () => [{ type: 'knowledge.changed', data: change }],
      }),
  })
  await vault.start()
  app = buildApp({
    config: loadConfig({ SCORE_MODE: 'fake', SCORE_HOME: path.join(dir, 'home') }),
    logger: false,
    port: scoreTeam({ db, ingest }).port,
    knowledge: vault,
    db,
    ingest,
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
  await vault.close()
  await ingest.close()
  db.close()
  fs.rmSync(dir, { recursive: true, force: true })
})

// RT.U2-12: the properties of a note and a deleted folder, over HTTP.
const send = (method: 'PUT' | 'POST' | 'DELETE', url: string, payload?: object, paired = true) =>
  app.inject({
    method,
    url: `/api/knowledge/${url}`,
    headers: { 'x-score-client': 'web', ...(paired ? { cookie } : {}) },
    ...(payload ? { payload } : {}),
  })
const tree = async (paired = true) =>
  (await app.inject({ url: '/api/knowledge/tree', headers: paired ? { cookie } : {} })).json<{
    notes: { path: string; tags: string[]; access: string }[]
  }>().notes

test('only a paired browser sets a right or a tag, or deletes a folder; the page sees both', async () => {
  await vault.writeNote('Old/a.md', { body: 'text\n', etag: null })
  const right = { path: 'Old/a.md', access: 'none' }
  const tags = { path: 'Old/a.md', add: ['Two Words'] }
  expect((await send('PUT', 'access', right, false)).statusCode).toBe(401)
  expect((await send('POST', 'tags', tags, false)).statusCode).toBe(401)
  expect((await send('DELETE', 'folders/Old?to=inbox', undefined, false)).statusCode).toBe(401)

  expect((await send('PUT', 'access', right)).json()).toEqual(right)
  expect((await send('POST', 'tags', tags)).json()).toMatchObject({ tags: ['two-words'] })
  expect((await send('PUT', 'access', { ...right, path: 'Old/none.md' })).statusCode).toBe(404)
  expect((await send('PUT', 'access', { ...right, access: 'all' })).statusCode).toBe(400)
  expect(await tree()).toContainEqual(
    expect.objectContaining({ path: 'Old/a.md', tags: ['two-words'], access: 'none' }),
  )
  expect((await tree(false)).map((note) => note.path)).not.toContain('Old/a.md')

  expect((await send('DELETE', 'folders/Old?to=inbox&contents=1')).statusCode).toBe(400)
  expect((await send('DELETE', 'folders/Old?to=inbox')).json()).toMatchObject({
    inbox: 'Inbox',
    moved: [{ from: 'Old/a.md', to: 'Inbox/a.md' }],
    leftBehind: [],
  })
  expect((await tree(false)).map((note) => note.path)).not.toContain('Inbox/a.md')
})

test('a tag is added to the note as it is now: text saved meanwhile stays, and an old etag is refused', async () => {
  const first = await vault.writeNote('a.md', { body: 'one\n', etag: null })
  await vault.writeNote('a.md', { body: 'two\n', etag: first.etag })
  const { etag } = (await send('POST', 'tags', { path: 'a.md', add: ['x'] })).json<{
    etag: string
  }>()
  expect((await vault.readNote('a.md')).body).toBe('two\n')
  const late = await send('PUT', 'notes/a.md', { body: 'late\n', etag: first.etag })
  expect(late.statusCode).toBe(412)
  expect((await send('PUT', 'notes/a.md', { body: 'three\n', etag })).statusCode).toBe(200)
  expect(await vault.readNote('a.md')).toMatchObject({ body: 'three\n', tags: ['x'] })
})

test('U212-d: Reports names a note agents may not see to a paired browser only', async () => {
  await reconcileAgents(ingest, await scoreTeam({ db, ingest }).port.engines.listAgentDetails())
  const secret = await vault.writeNote('secret-plan.md', { body: 'x\n', etag: null })
  await vault.writeNote('open.md', { body: '# See [[secret-plan]]\n', etag: null })
  expect(secret.path).toBe('secret-plan.md')
  db.sqlite.prepare("UPDATE knowledge_notes SET last_author = 'agent:builder'").run()
  const day = new Date().toISOString().slice(0, 10)
  const journey = async (paired: boolean) =>
    (
      await app.inject({
        url: `/api/reports/journey?from=${day}&to=${day}&tz=UTC`,
        headers: paired ? { cookie } : {},
      })
    ).body
  expect(await journey(false)).toContain('secret-plan')
  await send('PUT', 'access', { path: 'secret-plan.md', access: 'none' })
  expect(await journey(true)).toContain('secret-plan')
  expect(await journey(false)).not.toContain('secret-plan')
  expect(await journey(false)).toContain('open.md')
  vault.setAgentAccess(false)
  expect(await journey(true)).toContain('open.md')
  expect(await journey(false)).not.toContain('open.md')
})
