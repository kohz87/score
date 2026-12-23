import { afterEach, beforeEach, expect, test } from 'vitest'
import type { ScoreDb } from '../../src/db/index.ts'
import type { EnginePort } from '../../src/engines/registry.ts'
import type { Ingest } from '../../src/hub/ingest.ts'
import { migrated, storeProfile } from './engines-helpers.ts'
import { engineTakesWork, hermesJob, ownWorld, type HermesStandIn } from './own-work-helpers.ts'

// What the calls of the way in do beyond reaching the right side: copies of Hermes' jobs, repeats and refusals.

let db: ScoreDb
let ingest: Ingest
let port: EnginePort
let hermes: HermesStandIn
let woken: () => number
let back: (() => void)[]

beforeEach(() => {
  back = [engineTakesWork('score', true), engineTakesWork('codex', false)]
  db = migrated()
  ;({ hermes, ingest, port, woken } = ownWorld(db))
})
afterEach(async () => {
  back.forEach((undo) => undo())
  await ingest.close()
})

const JOB = { title: 'Morning', prompt: 'Sum up.', schedule: '0 9 * * *', timezone: 'UTC' } as const
const count = (table: string) =>
  (db.sqlite.prepare(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n

test('a Hermes job moves as a copy that is off; the old one stays as it is', async () => {
  hermes.jobs = [hermesJob('builder:j1', { title: 'Digest', description: 'All of it.' })]
  const moved = await port.moveRoutine('builder:j1', 'reviewer', 'k1')
  expect(moved.leftBehind).toBe('builder:j1')
  expect(moved.job).toMatchObject({
    ...{ by: 'score', agentId: 'reviewer', title: 'Digest', description: 'All of it.' },
    ...{ enabled: false, nextRunAt: null },
  })
  expect(hermes.calls.map(({ method }) => method)).toEqual(['listRoutines'])
  // The answer got lost and the person pressed again.
  expect((await port.moveRoutine('builder:j1', 'reviewer', 'k1')).job.id).toBe(moved.job.id)
  expect(count('score_repeating')).toBe(1)
})

test('a move to the agent that has it changes nothing', async () => {
  expect(await port.moveRoutine('builder:j1', 'builder', 'k1')).toMatchObject({
    ...{ leftBehind: null, job: { id: 'builder:j1' } },
  })
  expect(count('score_repeating')).toBe(0)
})

const NOT_WHOLE = 'Score can’t read this job’s whole text. Write it again here.'
test.each([
  ['cut', { descriptionComplete: false }, NOT_WHOLE],
  ['empty', { description: '' }, 'Score can’t copy this job. It has no text for the agent.'],
])('a job whose text is %s is never copied', async (_, change, message) => {
  hermes.jobs = [hermesJob('builder:j1', change)]
  await expect(port.moveRoutine('builder:j1', 'reviewer', 'k1')).rejects.toMatchObject({
    message,
  })
  expect(count('score_repeating')).toBe(0)
})

test('a job on a model only Hermes has isn’t moved to another engine', async () => {
  hermes.jobs = [hermesJob('builder:j1', { model: 'example-large', provider: 'example' })]
  await expect(port.moveRoutine('builder:j1', 'reviewer', 'k1')).rejects.toMatchObject({
    status: 409,
  })
})

test('the same create sent again gives what it made, and another request with that key is refused', async () => {
  const job = await port.createRoutine('reviewer', JOB, 'k1')
  expect((await port.createRoutine('reviewer', JOB, 'k1')).id).toBe(job.id)
  await expect(
    port.createRoutine('reviewer', { ...JOB, title: 'Evening' }, 'k1'),
  ).rejects.toMatchObject({ code: 'idempotency_conflict' })
  const task = await port.createTask({ title: 'Look', assignee: 'reviewer' }, 'k1')
  expect((await port.createTask({ title: 'Look', assignee: 'reviewer' }, 'k1')).id).toBe(task.id)
  await port.deleteRoutine(job.id)
  await expect(port.createRoutine('reviewer', JOB, 'k1')).rejects.toMatchObject({ status: 409 })
  expect([count('score_repeating'), count('score_tasks')]).toEqual([1, 1])
})

test('a new task waits for Start; a key that only looks like a plan’s step doesn’t start it', async () => {
  const task = await port.createTask({ title: 'Look', assignee: 'reviewer' }, 'plan:m1:0')
  expect(task.hermesStatus).toBe('todo')
  expect(woken()).toBe(1)
})

test('agents whose engine has no tasks or were removed are refused in words, and nothing is written', async () => {
  storeProfile(db, 'gone', 'score', true)
  const make = (assignee: string) => port.createTask({ title: 'Look', assignee }, assignee)
  await expect(make('designer')).rejects.toMatchObject({
    ...{ status: 422, message: 'Codex agents can only take room work for now, not tasks.' },
  })
  await expect(make('gone')).rejects.toMatchObject({ status: 409 })
  await expect(port.createRoutine('designer', JOB, 'k1')).rejects.toMatchObject({ status: 422 })
  await expect(
    port.createTask({ title: 'Look', assignee: 'builder', reviewer: 'reviewer' }, 'k2'),
  ).rejects.toMatchObject({ status: 501 })
  await expect(port.patchTask('t_builder', { assignee: 'reviewer' })).rejects.toMatchObject({
    ...{ status: 422, message: expect.stringContaining('kept by Hermes') },
  })
  expect([count('score_repeating'), count('score_tasks'), hermes.calls.length]).toEqual([0, 0, 0])
  expect(woken()).toBe(0)
})

test('Score’s own rows that Hermes answers with are not shown twice', async () => {
  const job = await port.createRoutine('builder', JOB, 'k1')
  hermes.jobs = [hermesJob(job.id), hermesJob('builder:j1')]
  expect((await port.listRoutines('builder')).map(({ id }) => id)).toEqual([job.id, 'builder:j1'])
})

test('a task made while Hermes is asked is in the answer', async () => {
  const answer = Promise.withResolvers<never>()
  hermes.fails = () => answer.promise
  const listed = port.listTasks()
  const made = await port.createTask({ title: 'Look', assignee: 'builder' }, 'k1')
  answer.resolve([] as never)
  expect((await listed).map(({ id }) => id)).toEqual([made.id])
})
