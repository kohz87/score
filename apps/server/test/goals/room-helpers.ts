import { GoalViewSchema, type GoalView, type Message } from '@score/contract'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, vi } from 'vitest'
import {
  addAgent,
  db,
  dir,
  makeRoom,
  rebootWith,
  request,
} from '../runtimes/coding-runtime-helpers.ts'

// A goal in a room, through the whole app (decision 257). Call `setupCodingRuntime` in the test file.

export const runner = { wake: vi.fn(), halt: vi.fn() }
type Boot = Parameters<typeof rebootWith>[0]

/** Two coding agents and Hermes agents in one room, a third coding agent outside of it. */
export async function roomWithOutsider(boot: Boot = { goals: { runner } }, lead = 'lead') {
  await addAgent()
  for (const id of ['mason', 'outsider']) {
    const folder = join(dir, id)
    mkdirSync(folder, { recursive: true })
    await addAgent({ id, name: id === 'mason' ? 'Mason' : 'Outsider', workspace: folder })
  }
  await rebootWith(boot)
  const room = await makeRoom()
  db.sqlite.prepare("UPDATE rooms SET routing = 'exchanges', lead_agent_id = ? WHERE id = ?").run(lead, room) // prettier-ignore
  members(room, ['lead', 'coder', 'mason'])
  runner.wake.mockClear()
  return room
}
export const members = (room: string, ids: string[]) =>
  db.sqlite.prepare('UPDATE rooms SET members = ? WHERE id = ?').run(JSON.stringify(ids), room)
export const directOf = async (agentId: string): Promise<string> =>
  (await request('GET', '/api/rooms'))
    .json<{ directs: { id: string; leadAgentId: string }[] }>()
    .directs.find(({ leadAgentId }) => leadAgentId === agentId)!.id
export const write = (room: string, text: string, more: object = {}) =>
  request('POST', `/api/rooms/${room}/messages`, { text, ...more })
export const errorOf = (response: { json(): unknown }) =>
  (response.json() as { error: { message: string; details?: unknown } }).error.message
export async function newGoal(room: string, text = '/goal Tidy the list', more: object = {}) {
  const response = await write(room, text, more)
  expect(response.statusCode, response.body).toBe(200)
  const { message } = response.json<{ message: Message }>()
  const part = message.parts.find(({ kind }) => kind === 'goal')
  return { message, id: part?.kind === 'goal' ? part.goalId : '' }
}
export const read = async (id: string): Promise<GoalView> =>
  GoalViewSchema.parse((await request('GET', `/api/goals/${id}`)).json<{ goal: unknown }>().goal)
export const press = (id: string, act: string, body: object = {}) =>
  request('POST', `/api/goals/${id}/${act}`, body)

export interface TurnRow {
  turn_id: string
  agent_id: string
  state: string
  input: string
  parent_message_id: string
  room_id: string
}
export const turnRows = () =>
  db.sqlite.prepare('SELECT * FROM message_runs ORDER BY rowid').all() as unknown as TurnRow[]
/** No turn waits or is at work any more. */
export const allQuiet = () =>
  vi.waitFor(
    () =>
      expect(turnRows().filter(({ state }) => ['pending', 'active'].includes(state))).toEqual([]),
    { timeout: 20_000, interval: 30 },
  )
