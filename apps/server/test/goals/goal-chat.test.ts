import { GoalViewSchema, StartedGoalsResponseSchema, type Job, type Message } from '@score/contract'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, vi } from 'vitest'
import { addAgent, db, request, rebootWith, setupCodingRuntime, workspace } from '../runtimes/coding-runtime-helpers.ts' // prettier-ignore

// Decision 240: what happens to a goal when its chat or its agent goes, and who stands on a new card (LW-j, LW-k).

setupCodingRuntime()
const runner = { wake: vi.fn(), halt: vi.fn() }

async function chatOf(agentId: string): Promise<string> {
  const { directs } = (await request('GET', '/api/rooms')).json<{ directs: { id: string; leadAgentId: string }[] }>() // prettier-ignore
  return directs.find(({ leadAgentId }) => leadAgentId === agentId)!.id
}
const say = (roomId: string, text: string, more: object = {}) =>
  request('POST', `/api/rooms/${roomId}/messages`, { text, ...more })
const errorOf = (response: { json(): unknown }) =>
  (response.json() as { error: { message: string } }).error.message
const read = async (id: string) =>
  GoalViewSchema.parse((await request('GET', `/api/goals/${id}`)).json<{ goal: unknown }>().goal)
const listed = async () =>
  StartedGoalsResponseSchema.parse((await request('GET', '/api/goals/started')).json()).goals

async function start(roomId: string, jobId?: string): Promise<string> {
  const said = await say(roomId, '/goal Tidy the list\nand test it', jobId ? { jobId } : {})
  expect(said.statusCode, said.body).toBe(200)
  const part = said.json<{ message: Message }>().message.parts.find(({ kind }) => kind === 'goal')
  const goalId = part?.kind === 'goal' ? part.goalId : ''
  expect((await request('POST', `/api/goals/${goalId}/start`, { version: 1 })).statusCode).toBe(200)
  return goalId
}
async function world() {
  await addAgent()
  await rebootWith({ goals: { runner } })
  runner.halt.mockClear()
  return chatOf('coder')
}

test('a chat with a goal at work isn’t closed, deleted or stopped from under it', async () => {
  const room = await world()
  const made = await request('POST', '/api/agents/coder/chats', {})
  expect(made.statusCode, made.body).toBeLessThan(300)
  const job = made.json<Job>()
  const goalId = await start(room, job.id)
  for (const [method, path] of [
    ['POST', '/close'],
    ['POST', '/end'],
    ['DELETE', ''],
  ] as const) {
    const refused = await request(method, `/api/jobs/${job.id}${path}`, method === 'POST' ? {} : undefined) // prettier-ignore
    expect([path, refused.statusCode, errorOf(refused)]).toEqual([path, 409, 'A goal is at work here. End the goal first.']) // prettier-ignore
  }
  await request('POST', `/api/goals/${goalId}/end`, {})
  expect((await request('DELETE', `/api/jobs/${job.id}`)).statusCode).toBeLessThan(300)
})

test('/goal takes no files', async () => {
  const room = await world()
  writeFileSync(join(workspace, 'a.txt'), 'x')
  for (const more of [
    { attachments: [{ workspace: { agentId: 'coder', path: 'a.txt' } }] },
    { refs: [{ jobId: 'x' }] },
  ]) {
    const refused = await say(room, '/goal Tidy the list', more)
    expect(errorOf(refused)).toBe('/goal takes no files. Name them in the goal’s text.')
  }
  expect(db.sqlite.prepare('SELECT 1 FROM goals').all()).toEqual([])
})

test('a removed agent’s goal ends with it and says why, and what works on it is stopped', async () => {
  const room = await world()
  const goalId = await start(room)
  expect(await listed()).toMatchObject([
    { id: goalId, agentId: 'coder', text: 'Tidy the list', state: 'waiting', paused: null },
  ])
  const { name } = (await read(goalId)).agents[0]!
  expect((await request('DELETE', '/api/coding-agents/coder')).statusCode).toBe(204)
  expect(await read(goalId)).toMatchObject({
    ...{ state: 'ended', paused: null },
    ended: { outcome: 'not_met', note: `${name} was removed from the team.` },
  })
  expect(runner.halt.mock.calls).toEqual([[goalId]])
  expect(await listed()).toEqual([])
})

test('a card that nobody started goes with its agent without a word to the runner', async () => {
  const room = await world()
  await say(room, '/goal Tidy the list')
  await request('DELETE', '/api/coding-agents/coder')
  expect(db.sqlite.prepare('SELECT state, outcome FROM goals').all()).toEqual([
    { state: 'ended', outcome: 'discarded' },
  ])
  expect(runner.halt).not.toHaveBeenCalled()
})

test('who is named in front of /goal is on its list; a name that can’t work on it is refused', async () => {
  await addAgent({ id: 'helper', name: 'Helper' })
  const room = await world()
  const refused = await say(room, '@coder @nobody /goal Tidy the list')
  expect([refused.statusCode, errorOf(refused)]).toEqual([
    400,
    'There is no agent called @nobody that can work on a goal.',
  ])
  const said = await say(room, '@Helper /goal Tidy the list')
  const part = said.json<{ message: Message }>().message.parts.find(({ kind }) => kind === 'goal')
  const goal = await read(part?.kind === 'goal' ? part.goalId : '')
  expect(goal.agents.map(({ agentId }) => agentId)).toEqual(['coder', 'helper'])
  expect(goal.orders).toMatchObject({ text: 'Tidy the list', starts: 'coder', added: ['helper'] })
})
