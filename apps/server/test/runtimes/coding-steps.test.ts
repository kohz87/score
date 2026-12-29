import {
  ChatWorkResponseSchema,
  HomeWorkResponseSchema,
  WorkStatusChangedSchema,
} from '@score/contract'
import { expect, test, vi } from 'vitest'
import * as lists from '../../src/domain/work-status/lists.ts'
import { OWN_STEPS } from '../../src/runtimes/coding/instructions.ts'
import {
  addAgent,
  boot,
  calls,
  app,
  coding,
  db,
  finished,
  makeRoom,
  request,
  roomId,
  runs,
  say,
  setupCodingRuntime,
} from './coding-runtime-helpers.ts'

// Decision 260 with the real runtime and made-up programs: the list that an agent keeps, from its records to what a page reads.

setupCodingRuntime()

const work = async (all = '') => {
  const said = await request('GET', `/api/work-status?roomId=${roomId}${all}`)
  expect(said.statusCode, said.body).toBe(200)
  return ChatWorkResponseSchema.parse(said.json()).work
}
const home = async () => {
  const said = await request('GET', '/api/work-status/home')
  return HomeWorkResponseSchema.parse(said.json()).home
}
const steps = async () =>
  (await work()).agents.flatMap((one) => one.steps.map((step) => step.state))
const told = () =>
  db.sqlite
    .prepare("SELECT data FROM events WHERE type = 'work-status.changed' ORDER BY seq")
    .all()
    .map((row) => WorkStatusChangedSchema.parse(JSON.parse(String(row['data']))))
const untilSteps = (...states: string[]) =>
  vi.waitFor(async () => expect(await steps()).toEqual(states), { timeout: 20_000, interval: 50 })

test('Claude Code: the list goes to the page step by step, and stays when the turn is over', async () => {
  await addAgent({ permission: 'workspace-write' })
  await makeRoom()
  await say('@coder [fixture:steps] write the page')
  await finished()
  expect(runs()[0]!.status).toBe('completed')
  expect(await work()).toMatchObject({
    ...{ show: true, done: 3, total: 3, goal: null },
    agents: [{ agentId: 'coder', state: 'done', runId: runs()[0]!.id }],
  })
  expect(await steps()).toEqual(['done', 'done', 'done'])
  // What comes while the one before is being written goes with the next.
  expect(
    told()
      .map((one) => one.done)
      .at(-1),
  ).toBe(3)
  expect(told().every((one) => one.roomId === roomId && one.total === 3)).toBe(true)
  // A short question afterwards leaves it.
  await say('@coder [fixture:basic] and what is that?')
  await finished(2)
  expect(await work()).toMatchObject({ show: true, done: 3, total: 3 })
  expect((await home()).lines).toEqual([])
})

test('a stop leaves the open steps not finished', async () => {
  await addAgent({ permission: 'workspace-write' })
  await makeRoom()
  await say('@coder [fixture:steps-slow] write the page')
  await untilSteps('done', 'doing', 'to_do')
  expect((await home()).lines).toMatchObject([
    { roomId, kind: 'works', step: 'Write the page', next: ['Run the tests'], done: 1, total: 3 },
  ])
  const at = db.sqlite.prepare('SELECT message_id AS id FROM message_runs').get()!
  await request('POST', `/api/rooms/${roomId}/messages/${at['id']}/stop`)
  await finished()
  expect(await work()).toMatchObject({ done: 1, total: 3, agents: [{ state: 'stopped' }] })
  expect(await steps()).toEqual(['done', 'left', 'left'])
  // The person did it, so it is no news.
  expect((await home()).lines).toEqual([])
})

test('a restart of Score too; it stays on Home until the chat is opened', async () => {
  await addAgent({ permission: 'workspace-write' })
  await makeRoom()
  await say('@coder [fixture:steps-slow] write the page')
  await untilSteps('done', 'doing', 'to_do')
  await coding.close()
  await app.close()
  await boot()
  await finished()
  expect(await steps()).toEqual(['done', 'left', 'left'])
  expect((await home()).lines).toMatchObject([{ kind: 'failed', restarted: true, done: 1, total: 3 }]) // prettier-ignore
  // Only an open page can say that it was seen: a hidden one reads the messages again too.
  expect((await request('GET', `/api/rooms/${roomId}/messages`)).statusCode).toBe(200)
  expect((await home()).lines).toHaveLength(1)
  // Who isn't connected can't take it off.
  const bare = { method: 'POST' as const, url: '/api/work-status/opened', payload: { roomId } }
  expect((await app.inject({ ...bare, headers: { 'x-score-client': 'web' } })).statusCode).toBe(401)
  expect((await home()).lines).toHaveLength(1)
  expect((await request('POST', '/api/work-status/opened', { roomId })).statusCode).toBe(204)
  expect((await home()).lines).toEqual([])
  expect(told().at(-1)).toMatchObject({ roomId, runId: null })
})

test('Codex: what it didn’t finish isn’t finished, though the turn ended well', async () => {
  await addAgent({ runtime: 'codex', permission: 'workspace-write' })
  await makeRoom()
  await say('@coder [fixture:steps] write the page')
  await finished()
  expect(runs()[0]!.status).toBe('completed')
  expect(await work()).toMatchObject({ done: 1, total: 2 })
  expect(await steps()).toEqual(['done', 'left'])
})

test('Codex without a tool for it: the steps in its messages, not the list it made for the person', async () => {
  await addAgent({ runtime: 'codex', permission: 'workspace-write' })
  await makeRoom()
  await say('@coder [fixture:checklist] write the page')
  await finished()
  expect(runs()[0]!.status).toBe('completed')
  expect(await work()).toMatchObject({ done: 2, total: 3 })
  expect((await work()).agents[0]!.steps.map(({ text }) => text)).not.toContain('Passport')
  expect(await steps()).toEqual(['done', 'done', 'left'])
})

test('a list that can’t be kept is no reason to end a turn', async () => {
  const broken = vi.spyOn(lists, 'saveList').mockImplementation(() => {
    throw new Error('no room left')
  })
  await addAgent({ permission: 'workspace-write' })
  await makeRoom()
  await say('@coder [fixture:steps] write the page')
  await finished()
  expect(broken).toHaveBeenCalled()
  broken.mockRestore()
  expect(runs()[0]!.status).toBe('completed')
  expect((await work()).total).toBe(0)
})

test('an agent that may change something is asked to keep a list, one that only looks is not', async () => {
  await addAgent({ id: 'worker', name: 'Worker', permission: 'workspace-write' })
  await addAgent({ id: 'looker', name: 'Looker', permission: 'read-only' })
  await addAgent({ id: 'cody', name: 'Cody', runtime: 'codex', permission: 'workspace-write' })
  await makeRoom()
  for (const [n, who] of ['worker', 'looker', 'cody'].entries()) {
    await say(`@${who} [fixture:basic] go`)
    await finished(n + 1)
  }
  const has = calls().map((call) => JSON.stringify(call).includes(JSON.stringify(OWN_STEPS[call.args.includes('exec') ? 'items' : 'tools']).slice(1, 90))) // prettier-ignore
  const env = calls().map((call) => JSON.stringify(call).includes('CLAUDE_CODE_ENABLE_TODO_TOOLS'))
  expect({ has, env }).toEqual({ has: [true, false, true], env: [true, false, false] })
})

test('a chat that isn’t there', async () => {
  await makeRoom()
  expect((await request('GET', '/api/work-status?roomId=nowhere')).statusCode).toBe(404)
  const other = `/api/work-status?roomId=${roomId}&jobId=another`
  expect((await request('GET', other)).statusCode).toBe(404)
})
