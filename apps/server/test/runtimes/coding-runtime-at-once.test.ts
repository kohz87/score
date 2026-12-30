import { expect, test, vi } from 'vitest'
import { changeJobSubagents, setCeiling } from '../../src/domain/subagents.ts'
import { goalRow } from '../../src/domain/goals/store.ts'
import { roomForGoal } from '../../src/domain/goals/work/room.ts'
import { claudeDriver } from '../../src/runtimes/coding/claude.ts'
import { codexDriver } from '../../src/runtimes/coding/codex.ts'
import { atOnceEnv, chatSettings, launchEnv } from '../../src/runtimes/coding/launch-env.ts'
import { buildChildEnv } from '../../src/runtimes/coding/env.ts'
import { newGoal, roomWithOutsider } from '../goals/room-helpers.ts'
import {
  addAgent,
  calls,
  coding,
  db,
  finished,
  makeRoom,
  request,
  roomId,
  runs,
  say,
  setEnv,
  setupCodingRuntime,
} from './coding-runtime-helpers.ts'

// How many agents of its own Claude Code may run at once (decision 270): the narrowest of the agent and the job, at every launch.

setupCodingRuntime()

const NAME = 'CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS'
type Launched = { atOnce?: string; settings?: string; prompt: string }
const launched = () => (calls() as unknown as Launched[]).filter(({ prompt }) => prompt)
/** The number in its environment and in its settings, which come first there. */
const told = (call = launched().at(-1)!) => [
  call.atOnce,
  (JSON.parse(call.settings!) as { env?: Record<string, string> }).env?.[NAME],
]
const ceiling = (maxConcurrent: number) =>
  db.tx((sqlite) => setCeiling(sqlite, 'coder', { maxConcurrent }))
const jobOf = (room: string) =>
  String(db.sqlite.prepare('SELECT id FROM jobs WHERE room_id = ? AND is_default = 1').get(room)!['id']) // prettier-ignore
const narrow = (job: string, maxConcurrent: number | null) =>
  db.tx((sqlite) => changeJobSubagents(sqlite, job, { maxConcurrent }))

test('a chat’s turn: 4 as long as nobody chose, then the agent’s number; a job can only lower it', async () => {
  await addAgent()
  await makeRoom()
  await say('@coder one')
  await finished(1)
  expect(told()).toEqual(['4', '4'])
  const response = await request('PUT', '/api/agents/coder/subagents', { maxConcurrent: 7 })
  expect(response.json()).toMatchObject({ control: 'limits', enabled: true, maxConcurrent: 7 })
  await say('@coder two')
  await finished(2)
  expect(told()).toEqual(['7', '7'])
  const job = jobOf(roomId)
  narrow(job, 2)
  await say('@coder three')
  await finished(3)
  expect(told()).toEqual(['2', '2'])
  narrow(job, 12)
  await say('@coder four')
  await finished(4)
  expect(told()).toEqual(['7', '7'])
  const wrong = await request('PUT', '/api/agents/coder/subagents', { maxConcurrent: 17 })
  expect(wrong.statusCode).toBe(400)
  // What only Hermes can set is refused, not kept in silence.
  const model = await request('PUT', '/api/agents/coder/subagents', { model: 'x' })
  expect(model.statusCode).toBe(422)
}, 60_000)

test('a value in Score’s own environment doesn’t reach the program', async () => {
  setEnv(NAME, '64')
  await addAgent()
  ceiling(3)
  await coding.startRun({ agentId: 'coder', input: 'go', turnId: 't-outer' })
  await vi.waitFor(() => expect(runs()[0]?.status).toBe('completed'), { timeout: 20_000 })
  expect(told()).toEqual(['3', '3'])
  const clean = buildChildEnv({ [NAME]: '64', PATH: '/bin' })
  expect(clean).toEqual({ PATH: '/bin' })
  // Even one that came through would be replaced, in long work too.
  const long = { [NAME]: '9' }
  const own = { long, keepsSteps: false, atOnce: atOnceEnv(claudeDriver, 5), box: null }
  expect(launchEnv({ [NAME]: '64' }, claudeDriver, own)[NAME]).toBe('5')
})

test('work on a goal: the chat’s lower number holds in the room of its own that it is done in', async () => {
  const room = await roomWithOutsider()
  const { id } = await newGoal(room)
  const hidden = roomForGoal(db.sqlite, goalRow(db.sqlite, id), '2026-12-30T00:00:00.000Z').room
  const turn = async (turnId: string, count: number) => {
    await coding.startRun({ agentId: 'coder', input: 'go', turnId, jobId: hidden.job_id })
    await vi.waitFor(() => expect(runs()[count - 1]?.status).toBe('completed'), { timeout: 20_000 })
  }
  ceiling(6)
  await turn('t-goal-1', 1)
  expect(told()).toEqual(['6', '6'])
  narrow(jobOf(room), 2)
  await turn('t-goal-2', 2)
  expect(told()).toEqual(['2', '2'])
}, 60_000)

test('RF-13: a number outside 1 to 16 that stands in the database counts as the nearest one, and the page opens', async () => {
  await addAgent()
  await makeRoom()
  const page = () => request('GET', '/api/agents/coder/subagents')
  for (const [stored, counts] of [
    [40, 16],
    [0, 1],
    [-3, 1],
  ] as const) {
    ceiling(stored)
    const answer = await page()
    expect(answer.statusCode, answer.body).toBe(200)
    expect(answer.json()).toMatchObject({ maxConcurrent: counts })
  }
  ceiling(16)
  const job = jobOf(roomId)
  narrow(job, 99)
  const { items } = (await request('GET', `/api/rooms/${roomId}/jobs`)).json()
  expect(items[0].subagents.maxConcurrent).toBe(16)
  narrow(job, 0)
  await say('@coder one')
  await finished(1)
  expect(told()).toEqual(['1', '1'])
}, 60_000)

test('Codex is told nothing, and its launch is as it was', () => {
  expect(atOnceEnv(codexDriver, 4)).toEqual({})
  const settings = { name: 'x.json', content: '{}' }
  expect(chatSettings(settings, {})).toBe(settings)
  expect(chatSettings(undefined, atOnceEnv(claudeDriver, 4))).toBeUndefined()
})
