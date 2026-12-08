import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { KnowledgeTreeSchema } from '@score/contract'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { buildApp } from '../../src/app.ts'
import { loadConfig } from '../../src/config.ts'
import { migrate, openDatabase, type ScoreDb } from '../../src/db/index.ts'
import { FakePort } from '../../src/hermes/fake/fake-port.ts'
import { createIngest, type Ingest } from '../../src/hub/ingest.ts'
import { KnowledgeVault } from '../../src/knowledge/vault.ts'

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
    port: new FakePort(1, {}, false),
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

const human = () => ({ 'x-score-client': 'web', cookie })
const call = (method: 'GET' | 'POST' | 'DELETE', url: string, payload?: object) =>
  app.inject({ method, url, headers: human(), ...(payload ? { payload } : {}) })

vi.setConfig({ testTimeout: 30_000 })

// EG.5: 2f0304da (3.14.5 review) hidden entries and links inside a folder are reported as left behind, never moved,
// followed or deleted, and they keep their folder.
test('a folder move leaves hidden files and links where they are and reports them', async () => {
  await vault.writeNote('src/a.md', { body: '# A\n', etag: null })
  fs.writeFileSync(path.join(dir, 'vault', 'src', '.secret'), 'x')
  fs.symlinkSync(path.join(dir, 'vault', 'Welcome.md'), path.join(dir, 'vault', 'src', 'ln'))
  const res = await call('POST', '/api/knowledge/folders/move', {
    from: 'src',
    to: 'dst',
    updateLinks: true,
  })
  expect(res.statusCode, res.body).toBe(200)
  const left = (res.json().leftBehind as { path: string }[]).map((item) => item.path).sort()
  expect(left).toEqual(['src/.secret', 'src/ln'])
  expect(res.json().moved).toBe(1)
  expect(fs.existsSync(path.join(dir, 'vault', 'dst', 'a.md'))).toBe(true)
  expect(fs.readFileSync(path.join(dir, 'vault', 'src', '.secret'), 'utf8')).toBe('x')
  expect(fs.existsSync(path.join(dir, 'vault', 'dst', '.secret'))).toBe(false)
  expect(fs.existsSync(path.join(dir, 'vault', 'Welcome.md'))).toBe(true)
  expect(
    KnowledgeTreeSchema.parse((await call('GET', '/api/knowledge/tree')).json()).folders,
  ).toContain('dst')
})

test('a folder delete keeps a hidden file inside and reports it', async () => {
  await vault.writeNote('trash/a.md', { body: '# A\n', etag: null })
  fs.writeFileSync(path.join(dir, 'vault', 'trash', '.keep'), 'x')
  const res = await call('DELETE', '/api/knowledge/folders/trash?contents=1')
  expect(res.statusCode, res.body).toBe(200)
  expect(res.json()).toMatchObject({ deleted: 1, leftBehind: [{ path: 'trash/.keep' }] })
  expect(fs.existsSync(path.join(dir, 'vault', 'trash', '.keep'))).toBe(true)
  expect(fs.existsSync(path.join(dir, 'vault', 'trash', 'a.md'))).toBe(false)
})
