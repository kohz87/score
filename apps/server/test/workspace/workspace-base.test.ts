import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import fc from 'fast-check'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { buildApp } from '../../src/app.ts'
import { loadConfig } from '../../src/config.ts'
import { migrate, openDatabase, type ScoreDb } from '../../src/db/index.ts'
import { FakePort } from '../../src/hermes/fake/fake-port.ts'
import { createIngest, type Ingest } from '../../src/hub/ingest.ts'
import { CliLocator } from '../../src/runtimes/coding/cli.ts'
import { CodingRuntime } from '../../src/runtimes/coding/service.ts'
import { makeAgentWorkspace, setWorkspaceBase, workspaceBase } from '../../src/workspace/base.ts'
import { rootPolicyFor } from '../../src/workspace/root-policy.ts'
import '../helpers/fast-check-seed.ts'
import { FAKE_CLI } from '../runtimes/coding-fixtures.ts'

// RT-runtime.md 10: where new agents' workspaces are made. HOME is a temporary folder here, never the person's.

let dir: string
let home: string
let score: string
let db: ScoreDb
let ingest: Ingest
let stop: (() => Promise<void>)[] = []

beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'score-base-')))
  home = join(dir, 'home')
  score = join(home, '.score')
  mkdirSync(score, { recursive: true })
  vi.stubEnv('HOME', home)
  db = openDatabase(join(dir, 'score.db'))
  migrate(db, fileURLToPath(new URL('../../migrations/', import.meta.url)))
  ingest = createIngest(db)
})
afterEach(async () => {
  for (const each of stop.reverse()) await each()
  stop = []
  await ingest.close()
  db.close()
  vi.unstubAllEnvs()
  rmSync(dir, { recursive: true, force: true })
})

const configOf = (env: Record<string, string> = {}) =>
  loadConfig({ SCORE_MODE: 'live', SCORE_HOME: score, ...env })
const folder = (...parts: string[]) => {
  const path = join(dir, ...parts)
  mkdirSync(path, { recursive: true })
  return path
}

async function server(env: Record<string, string> = {}) {
  const config = configOf(env)
  const port = new FakePort(1, { db }, false)
  await port.start(ingest)
  const coding = new CodingRuntime({
    db,
    ingest,
    locator: new CliLocator({ fakeCli: FAKE_CLI, cacheMs: 0 }),
    home: score,
    policy: rootPolicyFor(config),
  })
  const app = buildApp({ config, logger: false, db, ingest, port, coding })
  stop.push(
    () => port.stop(),
    () => coding.close(),
    async () => void (await app.close()),
  )
  const paired = await app.inject({
    method: 'POST',
    url: '/api/session/pair',
    headers: { 'x-score-client': 'web' },
    payload: { token: app.pairing.createToken() },
  })
  const cookie = paired.headers['set-cookie']!.toString().split(';')[0]!
  const headers = { 'x-score-client': 'web', cookie }
  return {
    app,
    get: () => app.inject({ method: 'GET', url: '/api/settings/workspaces', headers }),
    put: (base: unknown) =>
      app.inject({ method: 'PUT', url: '/api/settings/workspaces', headers, payload: { base } }),
    add: (id: string) =>
      app.inject({
        method: 'POST',
        url: '/api/coding-agents',
        headers,
        payload: {
          id,
          name: id,
          runtime: 'codex',
          style: { color: '#19C39A', shape: 'hexagon' },
          permission: 'read-only',
          acknowledgeReads: true,
        },
      }),
  }
}

test('SCORE_WORKSPACES wins over the saved setting, which wins over the default', async () => {
  const saved = folder('saved')
  const live = configOf()
  expect(workspaceBase(live, db)).toEqual({
    base: join(home, 'score-workspaces'),
    source: 'default',
  })
  expect(await setWorkspaceBase(live, db, rootPolicyFor(live), saved)).toEqual({
    base: saved,
    source: 'setting',
  })
  expect(workspaceBase(live, db)).toEqual({ base: saved, source: 'setting' })
  expect(workspaceBase(configOf({ SCORE_WORKSPACES: '~/mine' }), db)).toEqual({
    base: join(home, 'mine'),
    source: 'environment',
  })
  expect(workspaceBase({ mode: 'fake', workspaces: saved }, db)).toEqual({
    base: join(tmpdir(), 'score-workspaces'),
    source: 'default',
  })
})

test('SCORE_WORKSPACES must be a full path; an empty one counts as not set', () => {
  expect(configOf({ SCORE_WORKSPACES: '' }).workspaces).toBeUndefined()
  expect(configOf({ SCORE_WORKSPACES: '/srv/agents' }).workspaces).toBe('/srv/agents')
  for (const wrong of ['agents', './agents', '~someone/agents'])
    expect(() => configOf({ SCORE_WORKSPACES: wrong })).toThrow()
})

test('the route reads and saves the base; the next agent gets it, an earlier one keeps its folder', async () => {
  const { app, get, put, add } = await server()
  expect((await get()).json()).toEqual({ base: join(home, 'score-workspaces'), source: 'default' })
  const before = await add('first')
  expect(before.statusCode, before.body).toBe(201)
  expect(before.json().workspace).toBe(join(home, 'score-workspaces', 'first'))

  const saved = folder('saved')
  const response = await put(saved)
  expect(response.statusCode, response.body).toBe(200)
  expect(response.json()).toEqual({ base: saved, source: 'setting' })
  expect((await get()).json()).toEqual({ base: saved, source: 'setting' })
  expect((await add('second')).json().workspace).toBe(join(saved, 'second'))
  expect(db.sqlite.prepare("SELECT workspace FROM coding_agents WHERE id = 'first'").get()).toEqual(
    { workspace: join(home, 'score-workspaces', 'first') },
  )

  // Only a paired person may change it.
  const stranger = await app.inject({
    method: 'PUT',
    url: '/api/settings/workspaces',
    headers: { 'x-score-client': 'web' },
    payload: { base: saved },
  })
  expect(stranger.statusCode).toBe(401)
})

test('a base set by the environment can’t be changed from Settings', async () => {
  const base = folder('env')
  const { get, put } = await server({ SCORE_WORKSPACES: base })
  expect((await get()).json()).toEqual({ base, source: 'environment' })
  const response = await put(folder('other'))
  expect(response.statusCode).toBe(409)
  expect(response.json().error.code).toBe('read_only')
  expect(db.sqlite.prepare("SELECT 1 FROM meta WHERE key = 'workspaces.base'").get()).toBe(
    undefined,
  )
})

/** Folders that hold somebody's credentials or Score's own data, by their place under HOME. */
const FORBIDDEN = ['.score', '.hermes', '.ssh', '.codex', '.claude', '.gemini', '.score-journal']
const forbiddenConfig = () => configOf({ SCORE_JOURNAL_DIR: join(home, '.score-journal') })

test('a forbidden folder, one inside it or one that contains it is refused, also through a link', async () => {
  const config = forbiddenConfig()
  const policy = rootPolicyFor(config)
  await fc.assert(
    fc.asyncProperty(
      fc.constantFrom(...FORBIDDEN),
      fc.array(fc.stringMatching(/^[a-z]{1,8}$/), { maxLength: 3 }),
      fc.boolean(),
      async (name, below, linked) => {
        const target = folder('home', name, ...below)
        const link = join(dir, 'link')
        rmSync(link, { force: true })
        if (linked) symlinkSync(target, link)
        await expect(
          setWorkspaceBase(config, db, policy, linked ? link : target),
        ).rejects.toMatchObject({ status: 422, code: 'workspace_unavailable' })
        expect(workspaceBase(config, db).source).toBe('default')
      },
    ),
    { numRuns: 40 },
  )
  for (const wide of [home, dir, '/'])
    await expect(setWorkspaceBase(config, db, policy, wide)).rejects.toMatchObject({ status: 422 })
  await expect(setWorkspaceBase(config, db, policy, join(dir, 'missing'))).rejects.toMatchObject({
    status: 422,
  })
})

test('nothing is made under a forbidden base, not even an empty folder', async () => {
  const policy = rootPolicyFor(forbiddenConfig())
  for (const name of FORBIDDEN) {
    const real = folder('home', name)
    const link = join(dir, `link${name}`)
    symlinkSync(real, link)
    for (const base of [join(real, 'agents'), join(link, 'agents')])
      await expect(makeAgentWorkspace(base, 'lead', policy)).rejects.toMatchObject({
        code: 'workspace_unavailable',
      })
    expect(readdirSync(real)).toEqual([])
  }
  // An allowed base that doesn't exist yet is made with the agent's folder.
  const made = await makeAgentWorkspace(join(dir, 'new', 'base'), 'lead', policy)
  expect(made).toBe(join(dir, 'new', 'base', 'lead'))
})

test('a base that belongs to another user is refused before anything is made in it, from every source', async () => {
  const shared = folder('shared')
  const link = join(dir, 'to-shared')
  symlinkSync(shared, link)
  const policy = rootPolicyFor(configOf())
  // Everything on disk belongs to this user, so the check is told it runs as somebody else.
  const uid = vi.spyOn(process, 'getuid').mockReturnValue(process.getuid!() + 1)
  try {
    for (const base of [shared, link]) {
      await expect(makeAgentWorkspace(base, 'lead', policy)).rejects.toMatchObject({
        code: 'workspace_unavailable',
        message: `Score can’t make agents’ folders in ${base}. That folder belongs to another user.`,
      })
      expect(readdirSync(shared)).toEqual([])
    }
  } finally {
    uid.mockRestore()
  }
  expect(await makeAgentWorkspace(shared, 'lead', policy)).toBe(join(shared, 'lead'))
  const { add } = await server({ SCORE_WORKSPACES: shared })
  expect((await add('maker')).json().workspace).toBe(join(shared, 'maker'))
})

test('a new folder is never one that is there, nor a link; the agent’s own one is kept (NEW-2)', async () => {
  const policy = rootPolicyFor(configOf())
  const base = folder('agents')
  const own = (path: string | null) => ({
    mode: 0o700,
    onlyNew: { own: path === null ? [] : [path] },
  })
  const made = await makeAgentWorkspace(base, 'lead', policy, own(null))
  expect(statSync(made).mode & 0o777).toBe(0o700)
  writeFileSync(join(made, 'notes.txt'), 'another agent’s work')
  symlinkSync(folder('elsewhere'), join(base, 'builder'))
  for (const [id, path] of [
    ['lead', null],
    ['lead', join(base, 'other')],
    ['builder', null],
  ] as const)
    await expect(makeAgentWorkspace(base, id, policy, own(path))).rejects.toMatchObject({
      status: 422,
      code: 'workspace_unavailable',
      message: expect.stringContaining('already something'),
    })
  expect(await makeAgentWorkspace(base, 'lead', policy, own(made))).toBe(made)
  expect(readdirSync(made)).toEqual(['notes.txt'])
})

test('the approved policy of a worker is unchanged: the added folders are kept beside the old list', () => {
  const { forbidden, alsoForbidden } = rootPolicyFor(forbiddenConfig())
  expect(alsoForbidden).toEqual(
    ['.codex', '.claude', '.gemini', '.score-journal'].map((name) => join(home, name)),
  )
  for (const added of alsoForbidden!) expect(forbidden).not.toContain(added)
})
