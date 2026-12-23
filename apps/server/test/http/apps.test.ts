import { randomUUID } from 'node:crypto'
import {
  APP_HTML_MAX_BYTES,
  AppDataSchema,
  AppListSchema,
  APP_TOKENS_PER_DAY,
} from '@score/contract'
import { expect, test } from 'vitest'
import type { Renewal } from '../../src/apps/renewal.ts'
import { tidyApps } from '../../src/apps/tidy.ts'
import { DAY, desk, detailOf, FRAME, say, type Desk } from '../apps/helpers.ts'
import { insertRow, type Row } from '../db-helpers.ts'

const PAGE = '<p>15:00</p><script>count()</script>'
const make = async (server: Desk, path = 'standup-timer.html') =>
  detailOf(await server.send('POST', '/api/apps', server.put(path, PAGE)))

test('an app is saved from an agent’s folder, renamed, deleted and brought back, and everybody is told', async () => {
  const server = desk()
  const looked = await server.send(
    'POST',
    '/api/apps/check',
    server.put('standup-timer.html', PAGE),
  )
  expect(looked.json()).toEqual({ name: 'standup timer', problems: [] })
  expect(server.apps.list()).toEqual([])
  const made = await make(server)
  expect(made).toMatchObject({
    ...{ name: 'standup timer', version: 1, waiting: null, refresh: 'never', asksModel: false },
    from: { roomId: 'standup', title: 'standup', file: { path: 'standup-timer.html' } },
    ...{
      madeBy: { id: 'designer' },
      model: null,
      problems: [],
      dataAt: null,
      refreshProblem: null,
    },
    limits: { tokensPerDay: APP_TOKENS_PER_DAY, moneyPerDay: null },
    today: { tokens: 0, cost: 0, calls: 0, unknown: 0 },
    scripts: { run: false, reason: 'other' },
  })
  const at = `/api/apps/${made.id}`
  expect(detailOf(await server.send('GET', at, undefined, FRAME)).scripts).toEqual({ run: true })

  const model = { providerId: 'local', model: 'small' }
  const limits = { tokensPerDay: 5, moneyPerDay: 0.5 }
  const patch = { name: ' Daily\ntimer ', refresh: 'on_open', asksModel: true, model, limits }
  const changed = detailOf(await server.send('PATCH', at, patch))
  expect(changed).toMatchObject({ ...patch, name: 'Daily timer' })
  expect(detailOf(await server.send('PATCH', at, { model: null })).model).toBe(null)
  expect((await server.send('PATCH', at, {})).statusCode).toBe(400)
  // Without what renews apps, all of the change is refused.
  const daily = { refresh: { schedule: '0 8 * * *', timezone: 'UTC' }, name: 'Lost' }
  expect((await server.send('PATCH', at, daily)).statusCode).toBe(409)
  expect(server.apps.read(made.id).name).toBe('Daily timer')

  expect((await server.send('PUT', `${at}/state`, { state: { left: 3 } })).statusCode).toBe(204)
  const data = { data: null, at: null, state: { left: 3 } }
  expect(AppDataSchema.parse((await server.send('GET', `${at}/data`)).json())).toEqual(data)

  expect((await server.send('DELETE', at)).statusCode).toBe(204)
  for (const [method, url] of [
    ['GET', at],
    ['GET', `${at}/data`],
    ['GET', `${at}/versions/1/page`],
    ['DELETE', at],
    ['POST', `${at}/versions/1/restore`],
  ] as const)
    // prettier-ignore
    expect((await server.send(method, url)).statusCode, `${method} ${url}`).toBe(404)
  expect(AppListSchema.parse((await server.send('GET', '/api/apps')).json())).toEqual({
    ...{ apps: [], scripts: { run: false, reason: 'other', needs: 153 } },
  })
  const inFrame = await server.send('GET', '/api/apps', undefined, FRAME)
  expect(AppListSchema.parse(inFrame.json()).scripts).toEqual({ run: true })
  expect(detailOf(await server.send('POST', `${at}/undelete`))).toMatchObject({
    name: 'Daily timer',
  })
  expect(server.apps.data(made.id)).toEqual(data)

  await server.ingest.flushListeners()
  const told = server.events.map(({ type, data }) => [
    type,
    (data as { deleted?: boolean }).deleted,
  ])
  expect(told).toEqual([false, false, false, true, false].map((gone) => ['app.upserted', gone]))
})

test('saved twice with one key it is one app; a new version with one key is one version', async () => {
  const server = desk()
  const body = server.put('timer.html', PAGE)
  const key = { 'idempotency-key': randomUUID() }
  const [one, two] = await Promise.all(
    [0, 1].map(() => server.send('POST', '/api/apps', body, key)),
  )
  expect([one!.statusCode, two!.statusCode]).toEqual([201, 201])
  expect(two!.json()).toEqual(one!.json())
  expect(server.apps.list()).toHaveLength(1)
  // Without it the person wants a second one.
  expect(detailOf(await server.send('POST', '/api/apps', body)).name).toBe('timer 2')
})

test('a browser that isn’t paired gets 401 from every route, the page too', async () => {
  const server = desk()
  const { id } = await make(server)
  const at = `/api/apps/${id}`
  const body = server.put('timer.html', '<p>2</p>')
  const routes = [
    ['GET', '/api/apps'], ['POST', '/api/apps', body], ['POST', '/api/apps/check', body], ['GET', at],
    ['PATCH', at, { name: 'Mine' }], ['DELETE', at], ['POST', `${at}/undelete`],
    ['POST', `${at}/versions`, body], ['POST', `${at}/versions/1/accept`], ['POST', `${at}/versions/1/decline`],
    ['POST', `${at}/versions/1/restore`], ['DELETE', `${at}/versions/1`], ['GET', `${at}/versions/1/page`],
    ['GET', `${at}/data`], ['PUT', `${at}/state`, { state: 1 }],
    ['POST', `${at}/refresh`, { why: 'opened' }],
  ] as const // prettier-ignore
  // All there are: a new route has to be added here.
  const known = server.app.printRoutes({ commonPrefix: false }).match(/\b(GET|POST|PATCH|PUT|DELETE)\b/g)! // prettier-ignore
  expect(known).toHaveLength(routes.length)
  const before = server.apps.read(id)
  for (const [method, url, payload] of routes) {
    const answer = await server.send(method, url, payload, { cookie: 'other=1', ...FRAME })
    expect(answer.statusCode, `${method} ${url}`).toBe(401)
    expect(answer.json()).toMatchObject({ error: { code: 'not_paired' } })
  }
  expect(server.apps.list()).toHaveLength(1)
  expect(server.apps.read(id)).toEqual(before)
})

test('the page runs in a frame of Score’s, and stays still in a tab, as a small picture and by its waiting version', async () => {
  const server = desk()
  const { id } = await make(server)
  await server.apps.propose(id, {
    html: '\uFEFF<p>New</p>',
    agentId: 'designer',
    runId: null,
    note: '',
  })
  const page = (n: number | string, query = '', headers = FRAME) =>
    server.send('GET', `/api/apps/${id}/versions/${n}/page${query}`, undefined, headers)
  const runs = async (...asked: Parameters<typeof page>) =>
    String((await page(...asked)).headers['content-security-policy']).startsWith(
      'sandbox allow-scripts',
    )
  expect(await runs(1)).toBe(true)
  expect(await runs(1, '?still=1')).toBe(false)
  expect(await runs(1, '', { ...FRAME, 'sec-fetch-dest': 'document' })).toBe(false)
  const { headers, body } = await page(2)
  expect(headers['cache-control']).toBe('no-store')
  expect(body).toContain('<p>New</p>')
  expect(body).not.toContain('\uFEFF')
  for (const n of [3, 0, '1e0', '01', 'x']) expect([400, 404]).toContain((await page(n)).statusCode)
})

test('without its chat and its agent an app opens as before; there is only nobody to ask', async () => {
  const server = desk()
  const made = await make(server)
  const { sqlite } = server.db
  sqlite.exec(`DELETE FROM messages; DELETE FROM jobs; DELETE FROM rooms WHERE id = 'standup'`)
  sqlite.exec(
    `UPDATE agent_profiles SET removed_at = '2026-12-23T09:00:00.000Z' WHERE id = 'designer'`,
  )
  expect(server.apps.read(made.id)).toMatchObject({ version: 1, from: null, madeBy: null })
  const page = await server.send('GET', `/api/apps/${made.id}/versions/1/page`, undefined, FRAME)
  expect(page.body).toContain('15:00')
  // Saved again in another chat, it is of that one, and of the agent there.
  say(server, { id: 'again', roomId: 'direct', agentId: 'builder' })
  const body = { ...server.put('timer.html', '<p>2</p>'), roomId: 'direct', messageId: 'again' }
  const { app } = (await server.send('POST', `/api/apps/${made.id}/versions`, body)).json() as { app: object } // prettier-ignore
  expect(app).toMatchObject({ from: { roomId: 'direct', file: { path: 'timer.html' } }, madeBy: { id: 'builder' } }) // prettier-ignore
})

test('30 days after it was deleted an app is gone for good, with its versions, and not before', async () => {
  const server = desk()
  const [one, two] = [await make(server), await make(server)]
  await server.apps.remove(one.id)
  const undelete = () => server.send('POST', `/api/apps/${one.id}/undelete`)
  server.clock.now += 30 * DAY - 1
  expect(tidyApps(server.db, { now: server.clock.now })).toBe(0)
  expect((await undelete()).statusCode).toBe(200)
  await server.apps.remove(one.id)
  server.clock.now += 30 * DAY
  // Also when nobody has tidied up yet.
  expect((await undelete()).statusCode).toBe(404)
  expect(tidyApps(server.db, { now: server.clock.now })).toBe(1)
  expect(server.db.sqlite.prepare('SELECT DISTINCT app_id FROM app_versions').all()).toEqual([{ app_id: two.id }]) // prettier-ignore
})

test('a schedule is made, ended and named in the transaction of the app', async () => {
  const calls: unknown[] = []
  const renewal: Renewal = {
    choose: (_, app, wish) => {
      calls.push([app.name, app.refresh, wish])
      return { refresh: typeof wish === 'string' ? wish : { job: 'job-1' }, drafts: [] }
    },
    deleted: (_, app, deleted) => (calls.push([app.refresh, deleted]), []),
    renamed: (_, app, before) => (calls.push([before, app.name]), []),
    start: () => ({ answer: { started: true }, drafts: [] }),
    dispatch: () => {},
    problem: () => 'The last refresh failed.',
  }
  const server = desk({ renewal })
  const { id } = await make(server)
  const wish = { schedule: '0 8 * * 1', timezone: 'UTC' }
  const app = await server.apps.change(id, { name: 'Costs', refresh: wish })
  expect(app).toMatchObject({
    refresh: { job: 'job-1' },
    refreshProblem: 'The last refresh failed.',
  })
  await server.apps.remove(id)
  await server.apps.undelete(id)
  const job = { job: 'job-1' }
  expect(calls).toEqual([
    ['standup timer', 'Costs'],
    ['Costs', 'never', wish],
    [job, true],
    [job, false],
  ])
})

test('today counts a call of unknown use whole, and never makes an unknown price 0', async () => {
  const server = desk()
  const { id } = await make(server)
  let count = 0
  const call = (change: Row) =>
    insertRow(server.db.sqlite, 'app_calls', {
      ...{
        id: `call-${count++}`,
        app_id: id,
        day: '2026-12-23',
        provider: 'local',
        model: 'small',
      },
      ...{ reserved_tokens: 100, reserved_usd: 1, at: 'x', ended_at: 'x', ...change },
    })
  const today = () => server.apps.read(id).today
  call({ status: 'done', tokens: 7, cost_usd: 0.25 })
  call({ status: 'done', tokens: 9, cost_usd: 1, day: '2026-12-22' })
  call({ status: 'unknown' })
  call({ status: 'reserved', ended_at: null })
  call({ status: 'failed' })
  expect(today()).toEqual({ tokens: 207, cost: 2.25, calls: 4, unknown: 1 })
  call({ status: 'done', tokens: 1, cost_usd: null })
  expect(today()).toEqual({ tokens: 208, cost: null, calls: 5, unknown: 1 })
})

test('a page of 2 MB is sent and read in a time a person doesn’t wait for', async () => {
  const server = desk()
  const text = `${PAGE}${'<p class="x">Some words of a page</p>\n'.repeat(60_000)}`.slice(
    0,
    APP_HTML_MAX_BYTES,
  )
  const took: Record<string, number> = {}
  const timed = async <T>(what: string, act: () => Promise<T>): Promise<T> => {
    const start = performance.now()
    const value = await act()
    took[what] = Math.round(performance.now() - start)
    return value
  }
  const body = server.put('large.html', text)
  const { id } = detailOf(await timed('save', () => server.send('POST', '/api/apps', body)))
  const at = `/api/apps/${id}`
  await timed('settings again', () => server.send('GET', at))
  for (const [what, query] of [
    ['page', ''],
    ['still page', '?still=1'],
  ] as const) {
    const url = `${at}/versions/1/page${query}`
    const answer = await timed(what, () => server.send('GET', url, undefined, FRAME))
    expect(answer.statusCode).toBe(200)
  }
  console.info('A page of 2 MB, in ms:', took)
  for (const ms of Object.values(took)) expect(ms).toBeLessThan(5_000)
})
