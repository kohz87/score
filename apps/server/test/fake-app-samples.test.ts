import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AppAskResponseSchema, AppDetailSchema, AppListSchema, ReportsSchema } from '@score/contract' // prettier-ignore
import { afterEach, beforeEach, expect, test } from 'vitest'
import { loadConfig } from '../src/config.ts'
import { startServer } from '../src/start-server.ts'

// RT.U3-8: apps in the server as it really starts: the routes, the tools of agents, who asks a model, who hears of a refresh,
// and the two apps that fake mode shows with SCORE_DEMO_SAMPLES=1.
let home: string
const servers: Awaited<ReturnType<typeof startServer>>[] = []
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'score-app-samples-'))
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
  const send = (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: object) =>
    server.app.inject({ method, url, headers, ...(payload && { payload }) })
  const list = async () => AppListSchema.parse((await send('GET', '/api/apps')).json()).apps
  const app = async (id: string) =>
    AppDetailSchema.parse((await send('GET', `/api/apps/${id}`)).json())
  const data = async (id: string) => (await send('GET', `/api/apps/${id}/data`)).body
  return { send, list, app, data, stop: async () => servers.splice(0)[0]?.close() }
}

test('two apps to look at, once in a data folder', async () => {
  const before = await start(false)
  expect(await before.list()).toEqual([])
  await before.stop()

  const first = await start()
  const [costs, timer] = await first.list()
  expect(timer).toMatchObject({
    name: 'standup timer',
    version: 1,
    waiting: null,
    asksModel: false,
  })
  expect(timer!.from!.title).toBe('designer')
  expect(costs).toMatchObject({ name: 'cost dashboard', version: 2, waiting: 3, asksModel: true })
  for (const { id } of [costs!, timer!])
    expect(await first.app(id)).toMatchObject({ problems: [], refreshProblem: null })
  // The one is deleted, the other stays: nothing comes back.
  await first.send('DELETE', `/api/apps/${timer!.id}`)
  await first.stop()
  const second = await start()
  expect((await second.list()).map(({ name }) => name)).toEqual(['cost dashboard'])
})

test('an agent renews the data and makes a version, a model answers, and Usage has a row for it', async () => {
  const { send, list, app, data } = await start()
  const costs = (await list()).find(({ name }) => name === 'cost dashboard')!
  const old = await data(costs.id)
  expect(old).toContain('8.4')
  const refreshed = await send('POST', `/api/apps/${costs.id}/refresh`, { why: 'asked' })
  expect(refreshed.json()).toEqual({ started: true })
  await expect.poll(() => data(costs.id), { timeout: 20_000 }).toContain('9.4')

  const prompt = 'The costs of a team by day, as JSON: [{"day":"Mon","cost":1},{"day":"Tue","cost":3}]\nWhich?' // prettier-ignore
  const asked = await send('POST', `/api/apps/${costs.id}/ask`, { version: 2, prompt })
  expect(AppAskResponseSchema.parse(asked.json())).toMatchObject({
    text: 'Tue cost the most, $3.00: 75% of the week. (Made-up reply.)',
  })
  const report = ReportsSchema.parse((await send('GET', '/api/reports?range=7d')).json())
  expect(report.byApp).toMatchObject([{ name: 'App: cost dashboard', questions: 1 }])

  const { roomId } = (await app(costs.id)).from!
  const text = 'Change the app "cost dashboard": show the total first'
  expect((await send('POST', `/api/rooms/${roomId}/messages`, { text })).statusCode).toBeLessThan(300) // prettier-ignore
  await expect
    .poll(async () => (await app(costs.id)).versions[0]!.note, { timeout: 20_000 })
    .toBe('show the total first')
})
