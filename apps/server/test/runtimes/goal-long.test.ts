import { GoalResponseSchema } from '@score/contract'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { fakeGoalPlace } from '../../src/fake/goal-place.ts'
import { NEEDS_UNIT } from '../../src/runtimes/coding/service-long.ts'
import { begin, nothingLeft, press, questions, until } from './coding-long-helpers.ts'
import { beforeEachHarness, db, processLaunches, request } from './coding-units-runtime-helpers.ts'

// A goal whose agent works long (decision 241): what its turn waits for, the goal waits for too, and it costs no round.

beforeEach(beforeEachHarness)
afterEach(nothingLeft)

const goal = async (id: string) =>
  GoalResponseSchema.parse((await request('GET', `/api/goals/${id}`)).json()).goal
async function startGoal(): Promise<string> {
  // Asked for, the chat is made.
  const { directs } = (await request('GET', '/api/rooms')).json<{ directs: { id: string; leadAgentId: string }[] }>() // prettier-ignore
  const room = directs.find(({ leadAgentId }) => leadAgentId === 'coder')!
  const said = await request('POST', `/api/rooms/${room.id}/messages`, {
    text: '/goal Files',
  })
  expect(said.statusCode, said.body).toBe(200)
  const id = String(db.sqlite.prepare('SELECT id FROM goals').get()!['id'])
  const { version } = await goal(id)
  const started = await request('POST', `/api/goals/${id}/start`, { version })
  expect(started.statusCode, started.body).toBe(200)
  return id
}
const rounds = () => db.sqlite.prepare('SELECT count(*) AS n FROM goal_rounds').get()!['n']

test('a version it wasn’t tried with: the goal waits with the card, is stopped and goes on in the same round', async () => {
  await begin({ version: '2.1.355', goalPlace: fakeGoalPlace })
  const id = await startGoal()
  await until(() => expect(questions()).toHaveLength(1))
  expect(await goal(id)).toMatchObject({ state: 'running', round: 1 })
  expect(processLaunches).toBe(0)

  await request('POST', `/api/goals/${id}/stop`, {})
  await until(() => expect(questions()[0]!.status).not.toBe('pending'))
  expect(await goal(id)).toMatchObject({ state: 'paused', round: 1, paused: { reason: 'you' } })
  await request('POST', `/api/goals/${id}/go-on`, {})
  // As an ordinary turn, once the person says so.
  await press(1, 1)
  await until(() => expect(db.sqlite.prepare('SELECT count(*) AS n FROM goal_round_ends').get()!['n']).toBe(1)) // prettier-ignore
  await request('POST', `/api/goals/${id}/stop`, {})
  await request('POST', `/api/goals/${id}/end`, {})
  await until(() => expect(questions().every(({ status }) => status !== 'pending')).toBe(true))
})

test('without a unit nothing is started: the goal stands still and says why', async () => {
  await begin({ noUnit: true, goalPlace: fakeGoalPlace })
  const id = await startGoal()
  await until(() =>
    expect(db.sqlite.prepare('SELECT state FROM goals').get()!['state']).toBe('paused'),
  )
  const { paused, round } = await goal(id)
  expect([paused?.reason, round, rounds()]).toEqual(['asks', 1, 1])
  expect(paused!.note).toContain(NEEDS_UNIT.slice(0, 60))
  expect(processLaunches).toBe(0)
})
