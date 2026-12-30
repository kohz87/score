import type { WatchOverview } from '@score/contract'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { buildApp } from '../../src/app.ts'
import { loadConfig } from '../../src/config.ts'
import { fakeDriver } from '../../src/desks/desktop/driver/made-up.ts'
import { DRIVER_PIN } from '../../src/desks/desktop/driver/pin.ts'
import { createIngest, type Ingest } from '../../src/hub/ingest.ts'
import { onDesktop, recordFrame } from '../../src/domain/watch-store.ts'
import type { ServerDesks } from '../../src/start-server-desks.ts'
import { dir } from '../db-helpers.ts'
import { migrated, storeAgent, storeProfile } from '../engines/engines-helpers.ts'
import { FakeScheduler } from '../helpers/fake-scheduler.ts'
import { scoreTeam } from '../helpers/score-team.ts'

// NEW LD-14: the program that operates a Linux desktop comes only when a paired person presses for it, at a computer and with the password.

const URL_ = '/api/settings/linux-desktop/driver'
const PASSWORD = 'correct horse battery'
const PHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) Mobile/15E148 Safari/604.1'

let app: ReturnType<typeof buildApp>
let ingest: Ingest
let headers: Record<string, string>
let driver: ReturnType<typeof fakeDriver>
let fetched: ReturnType<typeof vi.spyOn>
let db: ReturnType<typeof migrated>
const stopDesktops = vi.fn(() => Promise.resolve())

beforeEach(async () => {
  db = migrated()
  stopDesktops.mockClear()
  ingest = createIngest(db)
  const { port } = scoreTeam({ db, ingest, scheduler: new FakeScheduler() })
  driver = fakeDriver(5)
  await driver.remove()
  fetched = vi.spyOn(driver, 'fetch')
  app = buildApp({
    ...{ config: loadConfig({ SCORE_MODE: 'fake', SCORE_HOME: dir }), logger: false },
    ...{ db, ingest, port, desks: { driver, running: () => [], reached: () => [], stopDesktops } as unknown as ServerDesks }, // prettier-ignore
  })
  const paired = await app.inject({
    ...{ method: 'POST', url: '/api/session/pair', headers: { 'x-score-client': 'web' } },
    payload: { token: app.pairing.createToken() },
  })
  headers = { 'x-score-client': 'web', cookie: paired.headers['set-cookie']!.toString().split(';')[0]! } // prettier-ignore
  await app.inject({
    ...{ method: 'PUT', url: '/api/session/security/password', headers },
    payload: { password: PASSWORD },
  })
})
afterEach(async () => {
  await app.close()
  await ingest.close()
})

const send = (method: 'GET' | 'POST' | 'DELETE', payload?: object, as = headers) =>
  app.inject({ method, url: URL_, headers: as, ...(payload && { payload }) })

test('the page hears how it stands, how large it is and under which licences', async () => {
  const answer = await send('GET')
  expect(answer.headers['cache-control']).toBe('no-store')
  expect(answer.json()).toEqual({
    ...{ state: 'not_set_up', reason: null, got: 0, bytes: 31_395_692, version: '0.86.0' },
    ...{ source: DRIVER_PIN.source, licences: DRIVER_PIN.licences },
    ...{ short: null, usedBy: [] },
  })
  const names = DRIVER_PIN.licences.map(({ name }) => name)
  expect(names).toEqual(['MIT', 'MPL-2.0', 'LGPL-2.1-or-later', 'OFL-1.1'])
})

test('it comes with the password; removing it needs none', async () => {
  const answer = await send('POST', { password: PASSWORD })
  expect([answer.statusCode, answer.json()]).toEqual([202, expect.objectContaining({ state: 'downloading' })]) // prettier-ignore
  await expect.poll(async () => (await send('GET')).json<{ state: string }>().state).toBe('ready')
  expect((await send('DELETE')).json()).toMatchObject({ state: 'not_set_up' })
})

test('nothing comes without the password, from a phone, from an agent or from nobody known', async () => {
  const right = { password: PASSWORD }
  const refused = [
    await send('POST', { password: 'wrong' }),
    await send('POST', {}),
    await send('POST', { ...right, address: 'https://elsewhere.example' }),
    await send('POST', right, { ...headers, 'user-agent': PHONE }),
    await send('POST', right, { 'x-score-client': 'web' }),
    await send('POST', right, { authorization: 'Bearer made-up' }),
  ]
  expect(refused.map(({ statusCode }) => statusCode >= 400 && statusCode < 500)).toEqual(refused.map(() => true)) // prettier-ignore
  expect(fetched).not.toHaveBeenCalled()
  expect((await send('DELETE', undefined, { 'x-score-client': 'web' })).statusCode).toBe(401)
  expect((await send('DELETE', undefined, { ...headers, 'user-agent': PHONE })).statusCode).toBe(
    403,
  )
})

test('it names who uses it; removed, every switch is off, whoever runs the agent, and stays off when it comes again', async () => {
  await send('POST', { password: PASSWORD })
  storeAgent(db, 'coder', 'codex')
  storeAgent(db, 'reader', 'codex')
  storeProfile(db, 'helper', 'score')
  db.sqlite
    .exec(`UPDATE coding_agents SET desktop = 1 WHERE id = 'coder'; UPDATE coding_agents SET browser = 1 WHERE id = 'reader';
    UPDATE agent_profiles SET desktop = 1 WHERE id = 'helper'`)
  const switches = () =>
    db.sqlite
      .prepare(
        "SELECT id, desktop FROM coding_agents UNION SELECT id, desktop FROM agent_profiles WHERE id IN ('helper')",
      )
      .all()
      .filter((row) => row['desktop'] === 1)
      .map((row) => row['id'])
  expect(switches()).toEqual(['coder', 'helper'])
  await expect.poll(async () => (await send('GET')).json<{ state: string }>().state).toBe('ready')
  const answer = (await send('DELETE')).json<{ state: string; usedBy: string[] }>()
  expect([answer.state, answer.usedBy, switches()]).toEqual(['not_set_up', [], []])
  expect(stopDesktops).toHaveBeenCalledExactlyOnceWith(['coder', 'helper'])
  expect(db.sqlite.prepare("SELECT browser FROM coding_agents WHERE id = 'reader'").get()).toEqual({ browser: 1 }) // prettier-ignore
  await send('POST', { password: PASSWORD })
  await expect.poll(async () => (await send('GET')).json<{ state: string }>().state).toBe('ready')
  expect(switches()).toEqual([])
})

// DT-28: the card in Results named the last thing done there by the screen the agent has now, and after "Remove" it has none.
test('the overview says of the last step whether it was on a desktop, also once the desktop is gone', async () => {
  storeProfile(db, 'helper', 'score')
  const last = async () => {
    const { items } = (await app.inject({ method: 'GET', url: '/api/watch/overview', headers })).json<WatchOverview>() // prettier-ignore
    const { surface, desktop } = items.find(({ agent }) => agent.id === 'helper')!
    return { surface, desktop }
  }
  const frame = (shown: Pick<Parameters<typeof recordFrame>[1], 'surface' | 'payload'>) =>
    recordFrame(db.sqlite, {
      ...{ agentId: 'helper', runId: null, at: new Date().toISOString(), callKey: null },
      ...{ ...shown, caption: 'Takes a picture' },
    })
  frame(onDesktop(null))
  expect(await last()).toEqual({ surface: 'browser', desktop: true })
  frame({
    surface: 'browser',
    payload: { url: 'https://example.com/', title: null, imageUrl: null },
  })
  expect(await last()).toEqual({ surface: 'browser', desktop: undefined })
})
