import fc from 'fast-check'
import { afterEach, beforeEach, expect, test } from 'vitest'
import type { ScoreDb } from '../../src/db/index.ts'
import { hiddenHermesWork, jobsOnTwice } from '../../src/domain/hermes-copy/copy-notes.ts'
import type { EnginePort } from '../../src/engines/registry.ts'
import type { Ingest } from '../../src/hub/ingest.ts'
import { migrated } from '../engines/engines-helpers.ts'
import { engineTakesWork, hermesJob as listed, NOW, ownWorld } from '../engines/own-work-helpers.ts'
import { hermesJob, moveOver } from './copied-work-helpers.ts'

// One Hermes job moved by hand: with the one mapper and the note of a copy (review R457 C, 6).

let db: ScoreDb
let ingest: Ingest
let port: EnginePort
let world: ReturnType<typeof ownWorld>
let back: (() => void)[]
beforeEach(() => {
  back = [engineTakesWork('score', true), engineTakesWork('codex', false)]
  db = migrated()
  world = ownWorld(db)
  ;({ ingest, port } = world)
  world.hermes.jobs = [listed('builder:j1', { timezone: 'UTC' })]
})
afterEach(async () => {
  back.forEach((undo) => undo())
  await ingest.close()
})
const jobs = () =>
  Number(
    db.sqlite.prepare('SELECT count(*) AS n FROM score_repeating WHERE removed_at IS NULL').get()![
      'n'
    ],
  )
let keys = 0
const move = (accepts?: string, to = 'reviewer') =>
  port.moveRoutine('builder:j1', to, `k${++keys}`, accepts)
const refusal = (moved: Promise<unknown>) =>
  moved.then(
    () => null,
    (error: { status: number; code: string; message: string; details?: { why: string } }) => error,
  )

test('what a job loses is said before anything is made, and only these words make the copy (property)', async () => {
  const seen = { asked: 0, whole: 0 }
  await fc.assert(
    fc.asyncProperty(
      fc.subarray(['script', 'skills', 'enabled_toolsets', 'workdir', 'context_from', 'newer']),
      fc.option(fc.integer({ min: 1, max: 5 }), { nil: null }),
      async (left, runsLeft) => {
        db.sqlite.exec('DELETE FROM score_repeating; DELETE FROM command_intents')
        world.more.set('builder:j1', { left, runsLeft })
        const refused = await refusal(move())
        if (left.length === 0 && runsLeft === null) {
          expect([refused, jobs()]).toEqual([null, 1])
          seen.whole += 1
          return
        }
        expect(refused).toMatchObject({ status: 409, code: 'job_changes' })
        const why = refused!.details!.why
        expect(refused!.message).toContain(why)
        if (left.includes('newer')) expect(why).toContain('newer')
        if (runsLeft !== null) expect(why).toContain('until you turn it off')
        expect((await refusal(move('Something else.')))?.code).toBe('job_changes')
        expect(jobs()).toBe(0)
        expect((await move(why)).job).toMatchObject({ agentId: 'reviewer', enabled: false })
        expect(jobs()).toBe(1)
        seen.asked += 1
      },
    ),
    { numRuns: 60 },
  )
  expect(Math.min(seen.asked, seen.whole * 20)).toBeGreaterThan(10)
})

test('a job that only runs a script is no agent’s work, whatever is accepted', async () => {
  world.more.set('builder:j1', { left: ['script', 'no_agent'] })
  const refused = await refusal(move('It runs a script, not the agent.'))
  expect(refused).toMatchObject({ status: 409, code: 'conflict' })
  expect(refused!.message).toContain('It runs a script, not the agent.')
  expect(jobs()).toBe(0)
})

test('the copy has its note: no second one by a move of its agent, and twice on is said', async () => {
  const { job } = await move()
  const old = hermesJob({ id: 'j1', enabled: true })
  // The agent is still on Hermes, so its own job stays in the list.
  expect(hiddenHermesWork(db.sqlite).jobs).toEqual(new Set())
  expect(jobsOnTwice(db.sqlite, 'builder', [old])).toEqual([])
  await port.patchRoutine(job.id, { enabled: true })
  expect(jobsOnTwice(db.sqlite, 'builder', [old]).map(({ jobId }) => jobId)).toEqual([job.id])
  const taken = moveOver(db, new Date(NOW).toISOString(), { jobs: [old] })
  expect([taken.jobs, jobs()]).toEqual([[job.id], 1])
  expect((await port.listRoutines('reviewer')).map(({ id }) => id)).toEqual([job.id])
})

test('asked again it is the same copy; for another agent it is refused until the copy is gone', async () => {
  const { job } = await move()
  expect((await move()).job.id).toBe(job.id)
  const other = await refusal(move(undefined, 'rj_x'))
  expect(other).toMatchObject({ status: 409, message: expect.stringContaining('a copy') as string })
  expect(jobs()).toBe(1)
  await port.deleteRoutine(job.id)
  expect((await move()).job.id).not.toBe(job.id)
  expect(jobs()).toBe(1)
})

test('an agent on Hermes keeps the job’s model by its name there', async () => {
  world.hermes.jobs = [
    listed('builder:j1', { timezone: 'UTC', model: 'example-large', provider: 'example' }),
  ]
  expect((await refusal(move()))?.details?.why).toBe('Uses the agent’s model.')
  expect((await move(undefined, 'rj_x')).job).toMatchObject({
    ...{ model: 'example-large', provider: 'example' },
  })
})
