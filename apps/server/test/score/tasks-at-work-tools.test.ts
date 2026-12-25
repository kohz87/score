import { afterEach, beforeEach, expect, test } from 'vitest'
import type { HandlerDeps } from '../../src/mcp/handlers/types.ts'
import { TASK_END_TOOLS } from '../../src/domain/score-tasks/tools.ts'
import { McpAccessStore } from '../../src/mcp/access.ts'
import { taskWorld, type TaskWorld } from './tasks-at-work-helpers.ts'

// R5-5e: `tasks.finish` and `tasks.block` reach only the task that the calling run works on.

let w: TaskWorld
let access: McpAccessStore
beforeEach(() => {
  w = taskWorld()
  access = new McpAccessStore(w.db)
  for (const id of ['builder', 'reviewer', 'lead'])
    access.patch(id, { enabled: true, writesEnabled: true })
})
afterEach(() => w.close())

const [finish, block] = TASK_END_TOOLS
const call = (
  agentId: string,
  tool = finish!,
  args: object = { result: 'Ready.', outcome: 'done' },
) =>
  tool.run({ agentId, via: 'mcp' }, args, {
    ...{ db: w.db, ingest: w.ingest, access },
  } as unknown as HandlerDeps) as Promise<unknown>
const refused = { status: 403, message: 'This isn’t your task.' }

test('the agent of the task ends it, and nobody else', async () => {
  await expect(call('builder')).rejects.toMatchObject(refused)
  const { id } = w.create({ roomId: 'team' })
  await w.wake()
  // Not started yet.
  await expect(call('builder')).rejects.toMatchObject(refused)
  const [turn] = w.dispatch()
  await expect(call('reviewer')).rejects.toMatchObject(refused)
  expect(await call('builder', block, { reason: 'Which color?' })).toEqual({ ok: true })
  expect(await call('builder')).toEqual({ ok: true })
  expect(w.task(id)).toMatchObject({
    status: 'running',
    answer: '{"kind":"finish","text":"Ready.","outcome":"done"}',
  })
  // The teammate it hands on to works in the same job, but it isn't their task.
  w.handOff(turn!, 'reviewer')
  await w.wake()
  const [second] = w.dispatch()
  await expect(call('reviewer')).rejects.toMatchObject(refused)
  w.end(second!)
  await w.wake()
  expect(w.task(id)).toMatchObject({ status: 'done', note: 'Ready.' })
  await expect(call('builder')).rejects.toMatchObject(refused)
})

test('ordinary talk in the task’s own Direct chat, and a client that can’t say which of two runs calls', async () => {
  w.talk('builder')
  const { id } = w.create()
  await w.wake()
  // The talk came first, so the task's turn waits behind it.
  const [talk] = w.dispatch()
  expect(w.status(id)).toBe('running')
  await expect(call('builder')).rejects.toMatchObject(refused)
  expect(() => w.say(talk!, 'finish', 'Ready.')).toThrow(expect.objectContaining(refused))
  // Somebody writes to it in a group chat meanwhile.
  w.h.ask('builder', 'Hello?')
  w.end(talk!)
  const turns = w.dispatch()
  expect(turns).toHaveLength(2)
  await expect(call('builder')).rejects.toMatchObject(refused)
  // The engine says which run it is.
  const own = turns.find(
    ({ turnId }) =>
      w.db.sqlite.prepare('SELECT chain_id FROM message_runs WHERE turn_id = ?').get(turnId)?.[
        'chain_id'
      ] === w.task(id).message_id,
  )!
  const caller = { agentId: 'builder', via: 'engine', runId: own.runId, assertOpen: () => {} }
  await finish!.run(caller as never, { result: 'Ready.' }, {
    ...{ db: w.db, ingest: w.ingest, access },
  } as unknown as HandlerDeps)
  expect(w.task(id).answer).toContain('Ready.')
})

test('the switches count at the moment of the write; a key in the text isn’t stored', async () => {
  const { id } = w.create()
  await w.wake()
  w.dispatch()
  const key = `sk-ant-${'a1B2'.repeat(12)}`
  await call('builder', finish, { result: `Ready, with ${key}` })
  expect(w.task(id).answer).toContain('Ready, with')
  expect(w.task(id).answer).not.toContain(key)
  access.patch('builder', { writesEnabled: false })
  await expect(call('builder', block, { reason: 'No.' })).rejects.toMatchObject({ status: 403 })
  expect(w.task(id).answer).toContain('finish')
})
