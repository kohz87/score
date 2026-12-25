import { setTimeout as wait } from 'node:timers/promises'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { writeBaseline } from '../../src/domain/team-rules.ts'
import { take } from '../../src/runtimes/score/tools/allowed.ts'
import { scoreCan } from '../engines/score-can.ts'
import { answersIn, reply, type Script } from '../score/team-helpers.ts'
import { isLead, LEAD, scoreLeadWorld, WORKER, type ScoreLeadWorld } from './score-lead-helpers.ts'

// RT.R3-11: a Score agent takes the steps of a job.

let world: ScoreLeadWorld | undefined
let back: () => void
beforeEach(() => void (back = scoreCan(true)))
afterEach(async () => {
  back()
  await world?.h.close()
  world = undefined
})

/** The lead gives the Score worker one step and ends the job after it; the worker does what `works` says. */
const oneStep =
  (works: Script): Script =>
  (request, input) => {
    if (!isLead(input)) return works(request, input)
    if (answersIn(request).length > 0) return reply('That is all for now.')
    if (!/^- s1 \[/m.test(input))
      return reply('I hand it out.', ['orch_assign', { agent: WORKER, instruction: 'Build it.' }])
    return /^- s1 \[succeeded/m.test(input)
      ? reply('Done.', ['orch_finish', { outcome: 'success', summary: 'It is built.' }])
      : reply('I wait.')
  }
const cleans = oneStep((request) =>
  answersIn(request).length > 0
    ? reply('It is clean.')
    : reply('I clean up.', ['shell', { command: 'rm -rf build' }]),
)
const workerRuns = ({ h }: ScoreLeadWorld) =>
  h.rows<{ id: string; status: string }>(
    "SELECT id, status FROM runs WHERE runtime = 'score' AND profile = ?",
    WORKER,
  )
const cards = ({ h }: ScoreLeadWorld) =>
  h.rows<{ status: string }>("SELECT status FROM approvals WHERE origin = 'score-agent'")

test('a worker waiting for a card waits, and isn’t lost; Stop closes the card and ends its run', async () => {
  world = await scoreLeadWorld({ script: cleans })
  const { h } = world
  const id = await world.start()
  await world.until(() => cards(world!).length === 1)
  await world.until(() => workerRuns(world!)[0]?.status === 'waiting_for_approval')
  // Several looks of the executor later it is still the same step, in the same state.
  await wait(500)
  expect(world.steps(id)[0]).toMatchObject({ status: 'admitted', agentId: WORKER })
  expect(world.status(id)).toBe('running')
  expect(h.rows('SELECT 1 FROM orc_attempts WHERE step_id IS NOT NULL')).toHaveLength(1)
  const team = await h.port.engines.listAgents()
  expect(team.find((agent) => agent.id === WORKER)?.status).toBe('waiting')

  await h.orch.stop(id)
  await world.until(() => workerRuns(world!)[0]?.status === 'cancelled')
  // Unlike Hermes, Score knows that its own run is over, so nobody is asked whether to wait on.
  await world.until(
    () =>
      h.rows("SELECT 1 FROM orc_attempts WHERE step_id IS NOT NULL AND state = 'terminated'")
        .length === 1,
  )
  expect(h.rows("SELECT 1 FROM orc_attempts WHERE state = 'unknown'")).toEqual([])
  expect(cards(world).filter(({ status }) => status === 'pending')).toEqual([])
  expect(h.rows("SELECT 1 FROM runs WHERE runtime = 'score' AND ended_at IS NULL")).toEqual([])
})

test('a restart in the middle of a step: the step has failed, its lead is told what is unknown, and goes on (NEW-3)', async () => {
  let restarted = false
  world = await scoreLeadWorld({
    script(request, input) {
      if (!isLead(input))
        return restarted
          ? reply('Built.')
          : [...reply('I begin.').slice(0, 1), { wait: 60_000 }, ...reply('Built.')]
      if (answersIn(request).length > 0) return reply('That is all for now.')
      if (!/^- s1 \[/m.test(input) || (/^- s1 \[failed/m.test(input) && !/^- s2 \[/m.test(input)))
        return reply('I hand it out.', ['orch_assign', { agent: WORKER, instruction: 'Build it.' }])
      return /^- s2 \[succeeded/m.test(input)
        ? reply('Done.', ['orch_finish', { outcome: 'success', summary: 'It is built.' }])
        : reply('I wait.')
    },
  })
  const { h } = world
  const id = await world.start()
  await world.until(() => workerRuns(world!)[0]?.status === 'running')
  // A command of it that isn't known to be gone is no proof yet.
  const run = workerRuns(world)[0]!.id
  h.db.sqlite
    .prepare(
      `INSERT INTO score_sandboxes (id, run_id, agent_id, kind, container_id, created_at)
       VALUES ('box', ?, ?, 'docker', 'made-up', ?)`,
    )
    .run(run, WORKER, new Date().toISOString())
  await h.restart({ beforeStart: () => void (restarted = true) })
  const first = () =>
    h.rows<{ state: string }>('SELECT state FROM orc_attempts WHERE run_id = ?', run)[0]!.state
  await world.until(() => first() === 'unknown')
  expect(workerRuns(world)[0]!.status).toBe('interrupted')
  h.db.sqlite.prepare('UPDATE score_sandboxes SET gone_at = ?').run(new Date().toISOString())
  h.orch.kick()
  await world.until(() => world!.status(id) === 'succeeded')
  expect(first()).toBe('terminated')
  expect(world.steps(id)[0]).toMatchObject({
    status: 'failed',
    result: expect.stringMatching(/Score restarted.*is unknown: look before you repeat it/s),
  })
  expect(workerRuns(world)).toHaveLength(2)
})

test('with approvals off the same worker is asked nothing, and the job ends', async () => {
  const ran: string[] = []
  world = await scoreLeadWorld({
    script: cleans,
    shell(allowed) {
      const call = take(allowed)
      ran.push(call.tool === 'shell' ? call.command : call.tool)
      return Promise.resolve({ state: 'ok', text: 'gone' })
    },
  })
  world.h.db.tx((sqlite) =>
    writeBaseline(sqlite, { mode: 'off', never: [], goAhead: [] }, new Date().toISOString()),
  )
  const id = await world.start()
  await world.until(() => world!.status(id) === 'succeeded')
  expect(ran).toEqual(['rm -rf build'])
  expect(cards(world)).toEqual([])
})

test('a job over its budget because of a Score worker pauses, and starts nothing more', async () => {
  // Each call costs $0.25, so the worker's five go over what is left.
  world = await scoreLeadWorld({
    script: oneStep((request) =>
      answersIn(request).length >= 4
        ? reply('Built.')
        : reply('More.', ['shell', { command: `ls ${answersIn(request).length}` }]),
    ),
  })
  const { h } = world
  const id = await world.start({ budgetUsd: 1 })
  await world.until(() => world!.status(id) === 'paused')
  expect(h.rows('SELECT pause_reason FROM orchestrations')).toEqual([{ pause_reason: 'budget' }])
  const runs = h.rows("SELECT 1 FROM runs WHERE runtime = 'score'").length
  await wait(400)
  expect(h.rows("SELECT 1 FROM runs WHERE runtime = 'score'")).toHaveLength(runs)
})

test('a step that finds no place is not tried again and again: it keeps its one attempt, and runs later', async () => {
  let free = false
  world = await scoreLeadWorld({ script: oneStep(() => reply('Built.')) })
  const { h } = world
  const real = h.score!.hasPlace
  let asked = 0
  Object.assign(h.score!, {
    hasPlace: (agentId?: string) => (agentId !== WORKER || (asked++, free)) && real(agentId),
  })
  const id = await world.start()
  // More looks than the 20 tries after which a step is given up.
  for (let i = 0; i < 30; i += 1) {
    h.orch.kick()
    await wait(20)
  }
  await world.until(() => asked > 20)
  const attempts = () =>
    h.rows('SELECT state, dispatch_generation FROM orc_attempts WHERE step_id IS NOT NULL')
  const before = attempts()
  expect(before).toHaveLength(1)
  expect(before[0]).toMatchObject({ state: 'created' })
  expect(workerRuns(world)).toEqual([])
  expect(world.status(id)).toBe('running')
  free = true
  // A place is free because a turn ended, and that end is what wakes the job.
  h.orch.kick()
  await world.until(() => world!.status(id) === 'succeeded')
  expect(attempts()).toHaveLength(1)
  expect(h.rows('SELECT 1 FROM runs WHERE profile = ?', LEAD).length).toBeGreaterThan(0)
})
