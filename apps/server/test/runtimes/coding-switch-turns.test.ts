import { beforeEach, expect, test, vi } from 'vitest'
import { reconcileAgents } from '../../src/domain/agents.ts'
import type { Ingest } from '../../src/hub/ingest.ts'
import {
  coding,
  db,
  dir,
  ingest,
  makeRoom,
  rebootWith,
  replies,
  runRow,
  runs,
  say,
  setEnv,
  setupCodingRuntime,
} from './coding-runtime-helpers.ts'
import {
  addClaude,
  flip,
  handedTurn,
  switchedLocator,
  turnsOf,
  type Began,
} from './coding-switch-helpers.ts'
import {
  openReplies,
  openRuns,
  recorder,
  SENTENCE,
  trapByName,
  type Recorder,
} from './engines-off-helpers.ts'

// RT.CC-1: what the switch of Claude Code does to turns that run, wait or are just about to start.

setupCodingRuntime()

let record: Recorder
const reboot = (ingestWrap?: (real: Ingest) => Pick<Ingest, 'submit'>) =>
  rebootWith({ locator: switchedLocator(record), ...(ingestWrap ? { ingestWrap } : {}) })
beforeEach(async () => {
  record = recorder(dir)
  await reboot()
  // On until somebody turns them off (RT.CC-5); most of these tests turn one on themselves.
  for (const runtime of ['claude-code', 'antigravity'] as const) flip({ on: false }, runtime)
  addClaude('one')
  addClaude('two')
  await reconcileAgents(ingest, await coding.details())
  await makeRoom()
})

const settled = () =>
  vi.waitFor(
    () => {
      expect(openRuns()).toEqual([])
      expect(openReplies()).toEqual([])
    },
    { timeout: 20_000, interval: 25 },
  )
const started = (count: number) =>
  vi.waitFor(() => expect(turnsOf(record)).toHaveLength(count), { timeout: 15_000, interval: 25 })
const said = () => JSON.stringify(replies().map((reply) => reply.parts))
const WAITS = 'Waiting for its turn: one Claude Code turn runs at a time'
/** What the chat was told of it, oldest first. */
const waits = () =>
  db.sqlite
    .prepare("SELECT data FROM events WHERE type = 'typing' ORDER BY seq")
    .all()
    .map((row) => JSON.parse(String(row['data'])) as { agentId: string; text: string | null })
    .map(({ agentId, text }) => [agentId, text])
const runOf = (agent: string) => runs().find((run) => run.profile === agent)!

test('off: a turn says so and nothing is started; on: it runs; off again: nothing', async () => {
  await say('@one please do it')
  await settled()
  expect(said()).toContain(SENTENCE['claude-code'])
  expect(record.started()).toEqual([])

  flip({ on: true })
  await say('@one please do it')
  await settled()
  expect(runs().at(-1)).toMatchObject({ profile: 'one', status: 'completed' })
  expect(turnsOf(record)).toHaveLength(1)

  flip({ on: false })
  record.clear()
  await say('@one and again')
  await settled()
  expect(record.started()).toEqual([])
})

test('turned off between the last check and the launch: the turn ends with the sentence, unstarted', async () => {
  await reboot((real) => ({
    submit: async (observation) => {
      const result = await real.submit(observation)
      // The run says "running" already; its program doesn't exist yet.
      if (observation.identity.endsWith(':running')) flip({ on: false })
      return result
    },
  }))
  flip({ on: true })
  await say('@one please do it')
  await settled()
  expect(turnsOf(record)).toEqual([])
  expect(runOf('one')).toMatchObject({ status: 'failed', error: SENTENCE['claude-code'] })
})

test('one turn at a time for all its agents; the next one goes when it ends, and says that it waits', async () => {
  flip({ on: true })
  await say('@one [fixture:slow] first')
  await started(1)
  await say('@two second')
  await vi.waitFor(() => expect(runOf('two')?.status).toBe('queued'), 10_000)
  await vi.waitFor(async () => {
    const two = (await coding.details()).find((agent) => agent.id === 'two')
    expect(two?.activity).toBe(WAITS)
  }, 10_000)
  expect(waits()).toEqual([['two', WAITS]])
  expect(turnsOf(record)).toHaveLength(1)
  await coding.stopRun({ agentId: 'one', runId: runOf('one').id })
  // It is given the talk so far, the slow first message included, so it doesn't end by itself.
  await started(2)
  // The chat stops saying it as soon as its turn has come.
  expect(waits()).toEqual([
    ['two', WAITS],
    ['two', null],
  ])
  await coding.stopRun({ agentId: 'two', runId: runOf('two').id })
  await settled()
})

test('a higher setting counts at once for a turn that waits', async () => {
  flip({ on: true })
  await say('@one [fixture:slow] first')
  await started(1)
  await say('@two [fixture:slow] second')
  await vi.waitFor(() => expect(runOf('two')?.status).toBe('queued'), 10_000)
  flip({ atOnce: 2 })
  await started(2)
  for (const id of ['one', 'two']) await coding.stopRun({ agentId: id, runId: runOf(id).id })
  await settled()
})

test('a waiting turn ends at once when it is stopped or the switch goes off; the running one goes on', async () => {
  addClaude('three')
  await reconcileAgents(ingest, await coding.details())
  flip({ on: true })
  await say('@one [fixture:slow] first')
  await started(1)
  await say('@two second')
  await say('@three third')
  await vi.waitFor(() => expect(runOf('three')?.status).toBe('queued'), 10_000)
  await coding.stopRun({ agentId: 'two', runId: runOf('two').id })
  await vi.waitFor(() => expect(runOf('two').status).toBe('cancelled'), 10_000)
  flip({ on: false })
  await vi.waitFor(() => expect(runOf('three').status).toBe('failed'), 10_000)
  expect(runOf('three').error).toContain('is turned off')
  expect(runOf('one').status).toBe('running')
  // Off doesn't keep it from being stopped.
  expect(await coding.stopRun({ agentId: 'one', runId: runOf('one').id })).toBe('stopped')
  await settled()
  expect(turnsOf(record)).toHaveLength(1)
})

test.each<[Began, boolean, boolean]>([
  ['person', false, true],
  ['schedule', false, false],
  ['schedule', true, true],
  ['task', true, false],
  ['trigger', true, false],
  ['app', true, false],
])('work begun by %s, may work on schedules: %s, starts: %s', async (began, may, goes) => {
  const id = may ? 'planner' : 'one'
  if (may) addClaude(id, true)
  flip({ on: true })
  const start = coding.startRun({ agentId: id, input: 'go on', turnId: handedTurn(id, began) })
  if (goes) {
    const { runId } = await start
    await vi.waitFor(() => expect(runRow(runId).status).toBe('completed'), 15_000)
  } else
    await expect(start).rejects.toMatchObject({
      ...{ status: 422, code: 'not_its_work' },
      message: expect.stringContaining(
        began === 'schedule' ? 'may not work on schedules' : 'works only for you',
      ),
    })
  expect(turnsOf(record)).toHaveLength(goes ? 1 : 0)
})

test('“May work on schedules” taken away while the turn waits: it isn’t started', async () => {
  addClaude('planner', true)
  flip({ on: true })
  await say('@one [fixture:slow] first')
  await started(1)
  const turnId = handedTurn('planner', 'schedule')
  const { runId } = await coding.startRun({ agentId: 'planner', input: 'go on', turnId })
  db.sqlite.prepare("UPDATE coding_agents SET may_schedule = 0 WHERE id = 'planner'").run()
  await coding.stopRun({ agentId: 'one', runId: runOf('one').id })
  await vi.waitFor(() => expect(runRow(runId).status).toBe('failed'), 15_000)
  expect(runRow(runId).error).toContain('may not work on schedules')
  expect(turnsOf(record)).toHaveLength(1)
})

test('a live session opens only when the program says it is signed in, so Score starts no sign-in', async () => {
  flip({ on: true })
  setEnv('PATH', `${trapByName(dir, record)}:${process.env['PATH']}`)
  for (const [answer, opens] of [
    ['out', false],
    ['odd', false],
    ['in', true],
  ] as const) {
    setEnv('SCORE_CODING_FAKE_CLAUDE_LOGIN', answer)
    expect((await coding.interactiveCommand('one')) !== null, answer).toBe(opens)
  }
  flip({ on: false })
  expect(await coding.interactiveCommand('one')).toBeNull()
})

// RT.CC-2
test('Antigravity has a switch and places of its own, and works for the person or an allowed schedule only', async () => {
  addClaude('gem', false, 'antigravity')
  addClaude('gemplanner', true, 'antigravity')
  await reconcileAgents(ingest, await coding.details())
  flip({ on: true })
  await say('@gem please do it')
  await settled()
  expect(said()).toContain(SENTENCE.antigravity)
  expect(record.runtimes()).not.toContain('antigravity')

  flip({ on: true }, 'antigravity')
  await say('@one [fixture:slow] first')
  await started(1)
  // Claude Code's one place is taken, and that is nothing to Antigravity.
  const rows: [string, Began, boolean][] = [
    ['gem', 'person', true],
    ['gem', 'schedule', false],
    ['gemplanner', 'schedule', true],
    ['gemplanner', 'trigger', false],
    ['gemplanner', 'app', false],
  ]
  for (const [id, began, goes] of rows) {
    const start = coding.startRun({ agentId: id, input: 'go on', turnId: handedTurn(id, began) })
    if (!goes) await expect(start, `${id} ${began}`).rejects.toMatchObject({ code: 'not_its_work' })
    else {
      const { runId } = await start
      await vi.waitFor(() => expect(runRow(runId).status).toBe('completed'), 15_000)
    }
  }
  expect(turnsOf(record, 'antigravity')).toHaveLength(2)
  // Nobody can tell whether it is signed in, so Score opens no session of it.
  expect(await coding.interactiveCommand('gem')).toBeNull()
  await coding.stopRun({ agentId: 'one', runId: runOf('one').id })
  await settled()
})
