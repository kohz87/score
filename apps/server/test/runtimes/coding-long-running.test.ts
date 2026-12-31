import { ChatRunningResponseSchema, type ChatRunning } from '@score/contract'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { ClaudeHost, STOP_ANSWER_MS } from '../../src/runtimes/coding/long-work/host.ts'
import { WorkState } from '../../src/runtimes/coding/long-work/work-state.ts'
import { saveWork } from '../../src/runtimes/coding/long-work/work-store.ts'
import {
  addAgent,
  app,
  beforeEachHarness,
  coding,
  db,
  replies,
  request,
  roomId,
  runs,
  say,
  seedLaunch,
} from './coding-units-runtime-helpers.ts'
import { allEnded, begin, nothingLeft, notes, running, stop } from './coding-long-helpers.ts'

// Decision 246: what runs beside a turn, over the wire, with the program's own way of ending one alone.

beforeEach(beforeEachHarness)
afterEach(async () => {
  vi.useRealTimers()
  await nothingLeft()
})

const at = async (): Promise<ChatRunning> => {
  const answer = await request('GET', `/api/coding-agents/at-work?roomId=${roomId}&over=1`)
  expect(answer.statusCode, answer.body).toBe(200)
  return ChatRunningResponseSchema.parse(answer.json()).running
}
const task = (id: string, what: string) =>
  request('POST', `/api/coding-agents/runs/${runs()[0]!.id}/tasks/${id}/${what}`)

test('one command is ended alone, by the program, and the turn goes on to its answer', async () => {
  await begin()
  expect(await at()).toMatchObject({ turns: [], items: [], over: [] })
  await say('@coder go [long:server]')
  await running('bg1')
  await vi.waitFor(
    async () =>
      expect((await at()).items).toMatchObject([
        { id: 'bg1', name: 'pnpm dev', state: 'running', canStop: true, only: true },
      ]),
    { timeout: 15_000 },
  )
  // Its last step is over long ago, so that isn't what it does now.
  const work = await request('GET', `/api/work-status?roomId=${roomId}`)
  expect(work.json().work.agents[0].now).toBe('Waits for what runs in the background')
  // The turn only waits, and its agent isn't "free".
  const team = (await request('GET', '/api/agents')).json() as {
    items: { id: string; status: string }[]
  }
  expect(team.items.find((one) => one.id === 'coder')?.status).toBe('working')
  const { turns } = await at()
  expect(turns).toMatchObject([{ state: 'waiting', roomId, messageId: replies()[0]!.id }])
  expect((await task('nobody', 'stop')).statusCode).toBe(409)
  expect((await task('bg1', 'stop')).statusCode).toBe(204)
  expect(notes().filter(({ told }) => told === 'stop_task')).toHaveLength(1)
  await allEnded()
  expect(JSON.stringify(replies()[0]!.parts)).toContain('it was stopped.')
  const after = await at()
  expect(after).toMatchObject({ turns: [], items: [] })
  expect(after.over).toMatchObject([{ id: 'bg1', state: 'stopped', canStop: false }])
  // Over: there is nothing left to end, and the person is told so.
  const late = await task('bg1', 'stop')
  expect(late.statusCode).toBe(409)
  expect(late.json().error.message).toBe('It has ended already, or can’t be stopped alone.')
})

test('a stopped turn takes everything with it', async () => {
  await begin()
  await say('@coder go [long:stop]')
  await running('bg1')
  // The turn is at work itself, so not only this keeps it open.
  expect((await at()).items).toMatchObject([{ id: 'bg1', only: false }])
  await stop()
  await allEnded()
  const { items, over } = await at()
  expect(items).toEqual([])
  expect(over.map((one) => one.state)).toEqual(['stopped'])
})

test('a failure goes from the list on every screen once it was opened', async () => {
  await begin()
  await say('@coder go [long:background]')
  await running('bg1')
  await allEnded()
  const work = db.sqlite.prepare('SELECT state FROM coding_work').get()!['state']
  const failed = String(work).replace('"state":"done"', '"state":"failed"')
  db.sqlite.prepare('UPDATE coding_work SET state = ?, unopened = 1').run(failed)
  expect((await at()).items).toMatchObject([{ id: 'bg1', state: 'failed' }])
  expect((await task('bg1', 'seen')).statusCode).toBe(204)
  expect((await task('bg1', 'seen')).statusCode).toBe(204)
  expect(await at()).toMatchObject({ items: [], over: [{ id: 'bg1' }] })
})

test('the chat must be of that room, and a stranger ends nothing', async () => {
  await begin()
  const wrong = await request('GET', `/api/coding-agents/at-work?roomId=${roomId}&jobId=nobody`)
  expect(wrong.statusCode).toBe(404)
  await say('@coder go [long:stop]')
  await running('bg1')
  const headers = { 'x-score-client': 'web' }
  for (const what of ['stop', 'seen']) {
    const url = `/api/coding-agents/runs/${runs()[0]!.id}/tasks/bg1/${what}`
    // Only the pairing is missing: with it the same request is allowed.
    const answer = await app.inject({ method: 'POST', url, headers })
    expect([answer.statusCode, answer.json().error.code]).toEqual([401, 'not_paired'])
  }
  expect(notes().filter(({ told }) => told === 'stop_task')).toEqual([])
  expect((await at()).items).toMatchObject([{ id: 'bg1', state: 'running' }])
  await stop()
  await allEnded()
})

test('after a crash the turn has nothing at work, and every open page is told', async () => {
  await addAgent()
  const { runId } = seedLaunch('releasing', { withUnit: true, receipts: ['released.json'] })
  const now = new Date().toISOString()
  const work = new WorkState(runId)
  work.record(
    {
      ...{ type: 'system', subtype: 'background_tasks_changed' },
      tasks: [{ task_id: 'bg1', task_type: 'local_bash', description: 'pnpm dev' }],
    },
    now,
  )
  db.tx((sqlite) => saveWork(sqlite, work.value(now)))
  const { seq } = db.sqlite.prepare('SELECT coalesce(max(seq), 0) AS seq FROM events').get()!
  await coding.recover()
  const told = () =>
    db.sqlite
      .prepare("SELECT data FROM events WHERE seq > ? AND type = 'long-work.changed'")
      .all(seq!)
      .map((row) => JSON.parse(String(row['data'])) as object)
  expect(told()).toMatchObject([{ runId, state: 'ended' }])
  expect(coding.workOf(runId)).toMatchObject({ state: 'ended', commands: [{ state: 'stopped' }] })
  // Once: another restart has nothing to say about it.
  await coding.recover()
  expect(told()).toHaveLength(1)
})

test('the host says what the program made of the wish', async () => {
  vi.useFakeTimers()
  const written: { request_id: string; request: { subtype: string; task_id: string } }[] = []
  const host = new ClaudeHost({ asker: null })
  const listed = (...ids: string[]) =>
    host.record({
      ...{ type: 'system', subtype: 'background_tasks_changed' },
      tasks: ids.map((id) => ({ task_id: id, task_type: 'local_bash', description: id })),
    })
  const answer = (subtype: string) =>
    host.record({
      type: 'control_response',
      response: { subtype, request_id: written.at(-1)!.request_id, response: {} },
    })
  listed('a', 'b')
  expect(await host.stopTask('a')).toBe('gone')
  host.attach({
    write: (text) => written.push(JSON.parse(text) as never) > 0,
    end: () => undefined,
  })
  expect(await host.stopTask('c')).toBe('gone')
  expect(written).toEqual([])
  const well = host.stopTask('a')
  expect(written).toMatchObject([{ request: { subtype: 'stop_task', task_id: 'a' } }])
  answer('success')
  expect(await well).toBe('stopped')
  const no = host.stopTask('b')
  answer('error')
  expect(await no).toBe('refused')
  const nothing = host.stopTask('b')
  vi.advanceTimersByTime(STOP_ANSWER_MS)
  expect(await nothing).toBe('silent')
  const ended = host.stopTask('b')
  host.end()
  expect(await ended).toBe('stopped')
})
