import type { AgentMemory } from '@score/contract'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { loadConfig } from '../src/config.ts'
import { SCENES } from '../src/fake/story-replies.ts'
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
  const send = (url: string, payload: object) =>
    server.app.inject({ method: 'POST', url, headers, payload })
  return { get, raw, send, stop: async () => servers.splice(0)[0]?.close() }
}
type Get = Awaited<ReturnType<typeof start>>['get']
interface Task {
  title: string
  by?: string
}
/** The story that fake mode tells by itself has tasks too, a moment after the start. */
const told = ({ title }: Task) => SCENES.some((scene) => scene.title === title)
const ownTasks = async (get: Get) => {
  const { columns } = await get<{ columns: Record<string, Task[]> }>('/api/tasks')
  return Object.entries(columns).flatMap(([column, tasks]) =>
    tasks
      .filter((task) => task.by === 'score' && !told(task))
      .map(({ title }) => ({ column, title })),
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
  const memory = await get<AgentMemory>('/api/agents/tester/memory-folder')
  expect(memory.notes.map(({ name, inPrompt }) => [name, inPrompt])).toEqual([
    ['About its work', true],
    ['About you', true],
  ])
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

test('three of the team have a screen with the samples, and it runs once the agent opens its browser', async () => {
  // Whose "Screen and browser" is off has none to look at.
  const none = 'unavailable'
  const states = async (get: Get) => {
    // A screen is looked up in Score's own list of the team, which reading the agents fills.
    await get('/api/agents')
    return Promise.all(
      ['builder', 'designer', 'reviewer', 'lead'].map(
        async (id) => (await get<{ state: string }>(`/api/agents/${id}/bot-screen`)).state,
      ),
    )
  }
  const plain = await start(false)
  expect(await states(plain.get)).toEqual([none, none, none, none])
  await plain.stop()

  const { get, raw, send } = await start()
  expect(await states(get)).toEqual(['off', 'off', 'off', none])
  const { directs } = await get<{ directs: { id: string; leadAgentId: string }[] }>('/api/rooms')
  const chat = directs.find(({ leadAgentId }) => leadAgentId === 'reviewer')!
  const text = '[fake:browser open https://form.example/]'
  await send(`/api/rooms/${chat.id}/messages`, { text })
  // The real gate asks before the first page.
  const card = async () =>
    (await get<{ items: { id: string; origin: string }[] }>('/api/approvals')).items.find(
      ({ origin }) => origin === 'score-agent',
    )
  await expect.poll(card, { timeout: 20_000 }).toBeDefined()
  await send(`/api/approvals/${(await card())!.id}/decision`, { choice: 'once' })
  await expect.poll(() => states(get), { timeout: 20_000 }).toEqual(['off', 'off', 'running', none])
  const png = await raw('/api/agents/reviewer/bot-screen/frame')
  expect(png.subarray(1, 4).toString('latin1')).toBe('PNG')
}, 60_000)

test('live mode never has them, whatever the variable says', () => {
  const config = loadConfig({ SCORE_HOME: home, SCORE_MODE: 'live', SCORE_DEMO_SAMPLES: '1' })
  expect(config.demoSamples).toBe(false)
  expect(existsSync(join(home, 'score.db'))).toBe(false)
})
