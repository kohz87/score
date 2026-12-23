import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { loadConfig } from '../src/config.ts'
import { startServer } from '../src/start-server.ts'

// RT.R4-10: the work that fake mode shows with SCORE_DEMO_SAMPLES=1, seeded through a real start of the server.
let home: string
const servers: Awaited<ReturnType<typeof startServer>>[] = []
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'score-work-samples-'))
})
afterEach(async () => {
  for (const server of servers.splice(0)) await server.close()
  rmSync(home, { recursive: true, force: true })
})

async function start(samples = true) {
  const env = { SCORE_HOME: home, SCORE_MODE: 'fake' }
  const config = loadConfig({ ...env, ...(samples ? { SCORE_DEMO_SAMPLES: '1' } : {}) })
  const server = await startServer(config, {
    logger: false,
    listen: async (app) => void (await app.ready()),
  })
  servers.push(server)
  const paired = await server.app.inject({
    method: 'POST',
    url: '/api/session/pair',
    headers: { 'x-score-client': 'web' },
    payload: { token: server.pairingToken },
  })
  const cookie = paired.headers['set-cookie']!.toString().split(';')[0]!
  const headers = { 'x-score-client': 'web', cookie }
  const get = async <T>(url: string) => (await server.app.inject({ url, headers })).json<T>()
  const raw = async (url: string) => (await server.app.inject({ url, headers })).rawPayload
  return { get, raw, stop: async () => servers.splice(0)[0]?.close() }
}
type Get = Awaited<ReturnType<typeof start>>['get']
interface Task {
  title: string
  by?: string
}
const ownTasks = async (get: Get) => {
  const { columns } = await get<{ columns: Record<string, Task[]> }>('/api/tasks')
  return Object.entries(columns).flatMap(([column, tasks]) =>
    tasks.filter(({ by }) => by === 'score').map(({ title }) => ({ column, title })),
  )
}
const workflows = async (get: Get) =>
  (await get<{ items: { name: string }[] }>('/api/workflows')).items.map(({ name }) => name).sort()
const notes = async (get: Get) => JSON.stringify(await get('/api/knowledge/tree'))
const jobs = async (get: Get) =>
  (await get<{ items: { title: string; by?: string }[] }>('/api/routines')).items
    .filter(({ by }) => by === 'score')
    .map(({ title }) => title)

test('the pages have something in them: also in a folder that was used before, and only once', async () => {
  // A folder from before, without the samples.
  const before = await start(false)
  expect(await ownTasks(before.get)).toEqual([])
  expect(await workflows(before.get)).toEqual([])
  await before.stop()

  const { get, stop } = await start()
  expect(await workflows(get)).toEqual(['Nightly export', 'Release notes', 'Weekly link check'])
  const runs = async () =>
    (await get<{ items: { status: string }[] }>('/api/workflow-runs')).items.map(
      (run) => run.status,
    )
  expect(await runs()).toHaveLength(3)
  await expect.poll(async () => new Set(await runs()).size, { timeout: 20_000 }).toBe(3)
  const tasks = await ownTasks(get)
  expect(tasks).toHaveLength(5)
  await expect
    .poll(async () => new Set((await ownTasks(get)).map(({ column }) => column)), {
      timeout: 20_000,
    })
    .toEqual(new Set(['planned', 'working', 'in_review', 'needs_you', 'done']))
  expect((await jobs(get)).sort()).toEqual([
    'Morning summary',
    'Refresh “cost dashboard”',
    'Weekly review of open tasks',
  ])
  const tree = await notes(get)
  for (const name of ['Release 2.4', 'Reviews', 'One quiet line', 'jobs-per-week.csv'])
    expect(tree).toContain(name)
  const memory = await get<{ items: unknown[] }>('/api/agents/tester/memory')
  expect(memory.items).toHaveLength(2)
  expect(await get('/api/agents/tester/skills')).toEqual({
    items: [{ name: 'release-notes', enabled: true }],
  })
  await stop()

  const again = await start()
  expect(await workflows(again.get)).toHaveLength(3)
  expect(await ownTasks(again.get)).toHaveLength(5)
  expect(await jobs(again.get)).toHaveLength(3)
  // Without SCORE_VAULT the notes last as long as the server, so they are there again.
  expect(await notes(again.get)).toContain('Release 2.4')
}, 90_000)

test('three desktops run with the samples and only builder’s without; each last step is what its picture shows', async () => {
  const states = async (get: Get) => {
    // A desktop is read from Score's own list of the team, which reading the agents fills.
    await get('/api/agents')
    return Promise.all(
      ['builder', 'designer', 'reviewer', 'lead'].map(
        async (id) => (await get<{ state: string }>(`/api/agents/${id}/bot-screen`)).state,
      ),
    )
  }
  const plain = await start(false)
  expect(await states(plain.get)).toEqual(['running', 'off', 'off', 'off'])
  await plain.stop()

  const { get, raw } = await start()
  await expect
    .poll(() => states(get), { timeout: 20_000 })
    .toEqual(['running', 'running', 'running', 'off'])
  const pictures = await Promise.all(
    ['builder', 'designer', 'reviewer'].map((id) => raw(`/api/agents/${id}/bot-screen/frame`)),
  )
  for (const png of pictures) expect(png.subarray(1, 4).toString('latin1')).toBe('PNG')
  expect(new Set(pictures.map((png) => png.toString('base64'))).size).toBe(3)
  for (const [id, caption] of [
    ['designer', 'Saved banner.png, 1200×630'],
    ['reviewer', 'Opened the activity feed'],
  ])
    await expect
      .poll(async () => JSON.stringify(await get(`/api/agents/${id}/watch`)), { timeout: 20_000 })
      .toContain(caption)
}, 60_000)

test('live mode never has them, whatever the variable says', () => {
  const config = loadConfig({ SCORE_HOME: home, SCORE_MODE: 'live', SCORE_DEMO_SAMPLES: '1' })
  expect(config.demoSamples).toBe(false)
  expect(existsSync(join(home, 'score.db'))).toBe(false)
})
