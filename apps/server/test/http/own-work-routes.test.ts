import { PlanStartResponseSchema, RoomSchema } from '@score/contract'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { HttpError } from '../../src/errors.ts'
import { ownWorkApp, type OwnWorkApp } from './own-work-helpers.ts'

// Every place that makes or changes a task, with an assignee of each engine: the row is Score's, and Hermes gets nothing.

let w: OwnWorkApp
let roomId: string
let hermesWrites: string[]
beforeEach(async () => {
  hermesWrites = []
  w = await ownWorkApp(
    (hermes) =>
      new Proxy(hermes, {
        get(target, name) {
          const value: unknown = Reflect.get(target, name, target)
          if (typeof value !== 'function') return value
          return (...args: unknown[]) => {
            if (
              /^(?:create|patch|delete|run|move|task).*(?:Task|Routine|Action)/.test(String(name))
            )
              hermesWrites.push(String(name))
            return (value as (...all: unknown[]) => unknown).apply(target, args)
          }
        },
      }),
  )
  const made = await w.post('/api/rooms', {
    name: 'work',
    leadAgentId: 'lead',
    members: ['lead', 'builder', 'reviewer', 'designer'],
  })
  roomId = RoomSchema.parse(made.json()).id
})
afterEach(async () => {
  vi.restoreAllMocks()
  await w.close()
})

const count = () => Number(w.rows('SELECT count(*) AS n FROM score_tasks')[0]!['n'])
const status = async (id: string) => (await w.get(`/api/tasks/${id}`)).json().hermesStatus as string

test.each(['builder', 'reviewer'])('New task, edit, comment and archive for %s', async (agent) => {
  const made = await w.post('/api/tasks', { title: 'Look', assignee: agent, start: 'now' }, 'once')
  expect(made.statusCode).toBe(201)
  expect(made.json()).toMatchObject({ by: 'score', assignee: agent })
  expect(made.json().startFailed).toBeUndefined()
  const { id } = made.json()
  expect(await status(id)).toBe('ready')
  const url = `/api/tasks/${id}`
  expect((await w.send('PATCH', url, { title: 'Look again' })).json().title).toBe('Look again')
  expect((await w.post(`${url}/actions`, { action: 'comment', text: 'Hi' })).statusCode).toBe(200)
  expect((await w.post(`${url}/actions`, { action: 'archive' })).json()).toMatchObject({
    hermesStatus: 'archived',
  })
  expect([count(), hermesWrites]).toEqual([1, []])
  expect(w.woken.times).toBeGreaterThanOrEqual(4)
})

test('for an agent without tasks each way in says why, and makes nothing', async () => {
  const told = 'Codex agents can’t take tasks in this version of Score.'
  const refused = await w.post('/api/tasks', { title: 'Look', assignee: 'designer' })
  expect([refused.statusCode, refused.json().error.message]).toEqual([422, told])
  const assigned = await w.post(`/api/rooms/${roomId}/messages`, {
    text: '/assign @designer Look at it',
  })
  expect([assigned.statusCode, assigned.json().error?.message]).toEqual([422, told])
  const mine = (await w.post('/api/tasks', { title: 'Look', assignee: 'reviewer' })).json()
  const passed = await w.send('PATCH', `/api/tasks/${mine.id}`, { assignee: 'designer' })
  expect(passed.statusCode).toBe(422)
  expect([count(), hermesWrites]).toEqual([1, []])
})

test('a create whose answer got lost gives the same task, also when it was archived since', async () => {
  const body = { title: 'Look', assignee: 'reviewer', start: 'now' }
  const { id } = (await w.post('/api/tasks', body, 'lost')).json()
  await w.post(`/api/tasks/${id}/actions`, { action: 'archive' })
  // The receipt is lost with the crash; only the key in the task is left.
  w.db.sqlite.exec('DELETE FROM request_receipts')
  const again = await w.post('/api/tasks', body, 'lost')
  expect(again.statusCode).toBe(201)
  expect(again.json()).toMatchObject({ id })
  expect(again.json().startFailed).toBeUndefined()
  expect([count(), await status(id)]).toEqual([1, 'archived'])
})

test.each(['builder', 'reviewer'])('/assign makes a task of Score’s for %s', async (agent) => {
  const sent = await w.post(`/api/rooms/${roomId}/messages`, {
    text: `/assign @${agent} Look at it`,
  })
  expect(sent.statusCode).toBeLessThan(300)
  const { taskId } = sent.json().command
  expect((await w.get(`/api/tasks/${taskId}`)).json()).toMatchObject({
    ...{ by: 'score', assignee: agent, roomId },
  })
  expect(hermesWrites).toEqual([])
})

async function planMessage() {
  w.replies['lead'] = ['- [ ] @builder Build it', '- [ ] @reviewer Review it'].join('\n')
  await w.post(`/api/rooms/${roomId}/messages`, { text: 'Ship it', planFirst: true })
  await w.advance(4000)
  const { items } = (await w.get(`/api/rooms/${roomId}/messages`)).json() as {
    items: { id: string; parts: { kind: string }[] }[]
  }
  return items.find(({ parts }) => parts.some(({ kind }) => kind === 'plan'))!.id
}

test('Start plan makes Score’s tasks that start by themselves, each once, over a crash between them', async () => {
  const url = `/api/rooms/${roomId}/messages/${await planMessage()}/plan/start`
  const submit = w.ingest.submit.bind(w.ingest)
  // Every write after the first task is lost, so the task exists and its plan doesn't know it.
  const crash = vi
    .spyOn(w.ingest, 'submit')
    .mockImplementation((observation) =>
      count() > 0 ? Promise.reject(new Error('stopped')) : submit(observation),
    )
  expect((await w.post(url)).statusCode).toBe(500)
  crash.mockRestore()
  expect([count(), w.rows('SELECT task_ids FROM plan_start_runs')[0]!['task_ids']]).toEqual([
    1,
    '[]',
  ])
  expect(await w.app.recoverPlanStarts!()).toBe(0)
  const { taskIds } = PlanStartResponseSchema.parse((await w.post(url)).json())
  expect(taskIds).toHaveLength(2)
  expect(count()).toBe(2)
  expect(await Promise.all(taskIds.map(status))).toEqual(['ready', 'todo'])
  expect((await w.get(`/api/tasks/${taskIds[1]}`)).json()).toMatchObject({
    ...{ by: 'score', assignee: 'reviewer', dependsOn: [taskIds[0]] },
  })
  expect(hermesWrites).toEqual([])
})

test('repeating jobs: made, changed, run by hand and removed as Score’s, in one chat of its own', async () => {
  const job = { title: 'Morning', prompt: 'Sum up.', schedule: '0 9 * * *', timezone: 'UTC' }
  const team = { name: 'reports', members: ['lead', 'builder'], leadAgentId: 'lead' }
  const deliverTo = RoomSchema.parse((await w.post('/api/team-rooms', team)).json()).id
  const made = await w.post('/api/agents/builder/routines', { ...job, deliverTo })
  expect(made.statusCode).toBe(200)
  expect(made.json()).toMatchObject({ by: 'score', deliverTo: { roomId: deliverTo } })
  // Where results go is the job's own; the table for Hermes' jobs has nothing of it.
  expect(w.rows('SELECT 1 FROM routine_targets')).toEqual([])
  const url = `/api/routines/${made.json().id}`
  expect((await w.send('PATCH', url, { title: 'Noon', spendCapUsd: 2 })).json()).toMatchObject({
    ...{ title: 'Noon', spendCapUsd: 2 },
  })
  expect((await w.post(`${url}/run`)).statusCode).toBe(200)
  // RT.CC-2: a person pressed it, so what it starts is their work.
  expect(w.db.sqlite.prepare('SELECT by_hand, pressed FROM score_fires').all()).toEqual([
    { by_hand: 1, pressed: 1 },
  ])
  await w.post('/api/agents/builder/pause')
  expect((await w.post(`${url}/run`)).json().error.code).toBe('paused')
  expect((await w.send('DELETE', url)).statusCode).toBe(200)
  expect((await w.post(`${url}/run`)).statusCode).toBe(404)
  expect(hermesWrites).toEqual([])
})

test('a job of Hermes still answers the changes it always did, and moves as a copy', async () => {
  const old = await w.hermes.createRoutine(
    'builder',
    { title: 'Old', prompt: 'Look.', schedule: '0 9 * * *' },
    'j',
  )
  const patched = await w.send('PATCH', `/api/routines/${old.id}`, { enabled: false })
  expect(patched.json()).toMatchObject({ by: 'hermes', enabled: false })
  const moved = await w.post(`/api/routines/${old.id}/move`, { agentId: 'reviewer' })
  expect(moved.json()).toMatchObject({
    ...{ leftBehind: old.id, job: { by: 'score', agentId: 'reviewer', enabled: false } },
  })
  expect(hermesWrites).toEqual(['patchRoutine'])
})

test('keeping the jobs on the agent’s model keeps Score’s own too, whatever it changes to', async () => {
  const make = (title: string, more: object = {}) =>
    w.post('/api/agents/builder/routines', {
      ...{ title, prompt: 'Look.', schedule: '0 9 * * *', timezone: 'UTC' },
      ...more,
    })
  const jobs = async () =>
    (await w.get('/api/agents/builder/routines')).json().items as {
      id: string
      title: string
      model: string | null
    }[]
  await w.hermes.createRoutine(
    'builder',
    { title: 'Old', prompt: 'Look.', schedule: '0 9 * * *' },
    'j',
  )
  await make('Follows')
  await make('Set', { model: { model: 'local-gpt-mini', provider: 'local' } })
  const now = (await w.get('/api/agents/builder')).json().model.id as string
  const pinned = (await w.post('/api/agents/builder/routines/pin')).json().pinned as string[]
  const kept = await jobs()
  expect(kept.filter(({ id }) => pinned.includes(id)).map(({ title }) => title)).toEqual([
    'Follows',
    'Old',
  ])
  expect(Object.fromEntries(kept.map(({ title, model }) => [title, model]))).toEqual({
    ...{ Follows: now, Old: now, Set: 'local-gpt-mini' },
  })
  // Pressed again it finds nothing that follows.
  expect((await w.post('/api/agents/builder/routines/pin')).json()).toEqual({ pinned: [] })
  // Another agent's jobs were not asked about.
  await w.post('/api/agents/lead/routines', {
    title: 'Other',
    prompt: 'Look.',
    schedule: '0 9 * * *',
  })
  await w.post('/api/agents/builder/routines/pin')
  expect((await w.get('/api/agents/lead/routines')).json().items[0].model).toBeNull()
})

// U14-c: the two keepers' jobs are pinned apart, and a refusal names the ones that still follow.
test('when Hermes refuses to pin, Score’s own jobs are pinned all the same and the answer names the rest', async () => {
  const daily = { prompt: 'Look.', schedule: '0 9 * * *' }
  const old = await w.hermes.createRoutine('builder', { title: 'Old', ...daily }, 'j')
  await w.post('/api/agents/builder/routines', { title: 'Own', timezone: 'UTC', ...daily })
  const now = (await w.get('/api/agents/builder')).json().model.id as string
  const refuse = vi.spyOn(w.hermes, 'pinFollowingRoutines')
  refuse.mockRejectedValue(new HttpError(409, 'conflict', 'Hermes refused.'))
  const refused = await w.post('/api/agents/builder/routines/pin')
  expect([refused.statusCode, refused.json().error]).toEqual([
    409,
    {
      code: 'conflict',
      message: 'Hermes refused.',
      details: { notPinned: [{ id: old.id, title: 'Old' }], unreadable: false },
    },
  ])
  const { items } = (await w.get('/api/agents/builder/routines')).json()
  expect(
    Object.fromEntries(
      items.map((one: { title: string; model?: string }) => [one.title, one.model ?? null]),
    ),
  ).toEqual({ Own: now, Old: null })
  // Once Hermes takes it, only that one is left to pin.
  refuse.mockRestore()
  expect((await w.post('/api/agents/builder/routines/pin')).json()).toEqual({ pinned: [old.id] })
})

test('a refused pin while Hermes’ jobs can’t be read says that there may be more', async () => {
  const daily = { prompt: 'Look.', schedule: '0 9 * * *', timezone: 'UTC' }
  await w.post('/api/agents/builder/routines', { title: 'Own', ...daily })
  const down = new HttpError(502, 'hermes_unavailable', 'Hermes didn’t answer.')
  vi.spyOn(w.hermes, 'pinFollowingRoutines').mockRejectedValue(down)
  vi.spyOn(w.hermes, 'listRoutines').mockRejectedValue(down)
  const refused = await w.post('/api/agents/builder/routines/pin')
  expect([refused.statusCode, refused.json().error.details]).toEqual([
    502,
    { notPinned: [], unreadable: true },
  ])
})

test('RT.U5-6, 7d: “I want to check the result” is off by default, follows the setting, and a task’s own choice wins', async () => {
  const made = async (more: object = {}) => {
    const { id } = (
      await w.post('/api/tasks', { title: 'Look', assignee: 'reviewer', ...more })
    ).json() as { id: string }
    return (await w.get(`/api/tasks/${id}`)).json().check as boolean
  }
  expect((await w.get('/api/settings/tasks')).json()).toEqual({ check: false })
  expect([await made(), await made({ check: true })]).toEqual([false, true])
  expect((await w.send('PUT', '/api/settings/tasks', { check: true })).json()).toEqual({
    check: true,
  })
  expect([await made(), await made({ check: false })]).toEqual([true, false])
})
