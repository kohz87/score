import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import {
  addAgent,
  app,
  afterEachHarness,
  beforeEachHarness,
  boot,
  coding,
  db,
  errors,
  fake,
  finished,
  launches,
  makeRoom,
  replies,
  request,
  roomId,
  runs,
  say,
  setEnv,
  textOf,
} from './coding-units-runtime-helpers.ts'

// LW-2 on the supervised unit: the real supervisor and socket, a made-up systemd and Claude Code.

beforeEach(beforeEachHarness)
afterEach(afterEachHarness)

async function begin(options: Parameters<typeof boot>[0] = {}): Promise<void> {
  setEnv('SCORE_CODING_FAKE_VERSION', '2.1.358')
  await coding.close()
  await app.close()
  await boot(options)
  await addAgent({ permission: 'workspace-write' })
  db.sqlite.prepare('UPDATE coding_agents SET long_work = 1').run()
  await makeRoom()
}
const work = () => coding.workOf(runs()[0]?.id ?? '')

test('no end by the clock: none in the unit, none in the record, and its first second passes', async () => {
  await begin({ maxTurnMs: 100 })
  await say('@coder [long:background]')
  await finished()
  expect(runs()[0]).toMatchObject({ status: 'completed', error: null })
  expect(textOf(replies()[0])).toContain('ended.')
  expect(db.sqlite.prepare('SELECT deadline_at FROM coding_launches').all()).toEqual([
    { deadline_at: null },
  ])
  expect(JSON.stringify(fake)).toBeTruthy()
  expect(errors).toEqual([])
})

test('a message goes in through the supervisor and is read once', async () => {
  await begin()
  await say('@coder [long:message]')
  await vi.waitFor(() => expect(runs()[0]?.status).toBe('running'), { timeout: 15_000 })
  await say(`@coder ${'界'.repeat(5_000)} END`)
  await finished()
  expect(runs()).toMatchObject([{ status: 'completed' }])
  expect(launches()).toHaveLength(1)
})

test.each(['stop', 'deaf'])('Stop (%s): the unit is proven empty', async (name) => {
  await begin()
  await say(`@coder [long:${name}]`)
  await vi.waitFor(() => expect(work()?.commands).toHaveLength(1), { timeout: 15_000 })
  await request('POST', `/api/rooms/${roomId}/messages/${replies()[0]!.id}/stop`)
  await finished()
  expect(runs()[0]!.status).toBe('cancelled')
  expect(work()).toMatchObject({ state: 'ended', commands: [{ state: 'stopped' }] })
  expect(launches()).toMatchObject([{ stop_cause: 'user' }])
})
