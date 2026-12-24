import { beforeEach, expect, test, vi } from 'vitest'
import { PERSONAL_TURNS_AT_ONCE } from '@score/contract'
import { reconcileAgents } from '../../src/domain/agents.ts'
import {
  coding,
  db,
  dir,
  ingest,
  makeRoom,
  rebootWith,
  runRow,
  runs,
  say,
  setEnv,
  setupCodingRuntime,
} from './coding-runtime-helpers.ts'
import { addClaude, handedTurn, turnsOf, type Began } from './personal-helpers.ts'
import {
  openReplies,
  openRuns,
  recorder,
  serverLocator,
  trapByName,
  type Recorder,
} from './engines-off-helpers.ts'

// RT.CC-1, RT.CC-6: at most three turns of Claude Code run at once, and three of Antigravity, and what may start one.

setupCodingRuntime()

const FIRST = ['one', 'two', 'three'] as const
const NEXT = ['four', 'five'] as const
let record: Recorder
beforeEach(async () => {
  record = recorder(dir)
  await rebootWith({ locator: serverLocator(record) })
  for (const id of [...FIRST, ...NEXT]) addClaude(id)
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
const WAITS = 'Waiting for its turn: 3 Claude Code turns run at a time'
/** What the chat was told of it, oldest first. */
const waits = () =>
  db.sqlite
    .prepare("SELECT data FROM events WHERE type = 'typing' ORDER BY seq")
    .all()
    .map((row) => JSON.parse(String(row['data'])) as { agentId: string; text: string | null })
    .map(({ agentId, text }) => [agentId, text])
const runOf = (agent: string) => runs().find((run) => run.profile === agent)!
const stop = (agent: string) => coding.stopRun({ agentId: agent, runId: runOf(agent).id })
const queued = (agent: string) =>
  vi.waitFor(() => expect(runOf(agent)?.status).toBe('queued'), 10_000)
/** Every place taken, by turns that end only when they are stopped. */
async function full(): Promise<void> {
  for (const [at, id] of FIRST.entries()) {
    await say(`@${id} [fixture:slow] go`)
    await started(at + 1)
  }
}

test('three turns at once for all its agents; the others go in order as places come free, and say that they wait', async () => {
  expect(PERSONAL_TURNS_AT_ONCE).toBe(FIRST.length)
  await full()
  for (const id of NEXT) {
    await say(`@${id} [fixture:slow] go`)
    await queued(id)
  }
  await vi.waitFor(async () => {
    const four = (await coding.details()).find((agent) => agent.id === 'four')
    expect(four?.activity).toBe(WAITS)
  }, 10_000)
  expect(waits()).toEqual(NEXT.map((id) => [id, WAITS]))
  expect(turnsOf(record)).toHaveLength(3)
  await stop('two')
  await started(4)
  await vi.waitFor(() => expect(runOf('four').status).toBe('running'), 10_000)
  expect(runOf('five').status).toBe('queued')
  // The chat stops saying it as soon as its turn has come.
  expect(waits()).toEqual([...NEXT.map((id) => [id, WAITS]), ['four', null]])
  await stop('one')
  await started(5)
  for (const id of ['three', ...NEXT]) await stop(id)
  await settled()
})

test('a waiting turn ends at once when it is stopped, unstarted; the running ones go on', async () => {
  await full()
  await say('@four and you')
  await queued('four')
  await stop('four')
  await vi.waitFor(() => expect(runOf('four').status).toBe('cancelled'), 10_000)
  for (const id of FIRST) expect(runOf(id).status).toBe('running')
  for (const id of FIRST) await stop(id)
  await settled()
  expect(turnsOf(record)).toHaveLength(3)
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
  await full()
  const turnId = handedTurn('planner', 'schedule')
  const { runId } = await coding.startRun({ agentId: 'planner', input: 'go on', turnId })
  db.sqlite.prepare("UPDATE coding_agents SET may_schedule = 0 WHERE id = 'planner'").run()
  for (const id of FIRST) await stop(id)
  await vi.waitFor(() => expect(runRow(runId).status).toBe('failed'), 15_000)
  expect(runRow(runId).error).toContain('may not work on schedules')
  expect(turnsOf(record)).toHaveLength(3)
})

test('a live session opens only when the program says it is signed in, so Score starts no sign-in', async () => {
  setEnv('PATH', `${trapByName(dir, record)}:${process.env['PATH']}`)
  for (const [answer, opens] of [
    ['out', false],
    ['odd', false],
    ['in', true],
  ] as const) {
    setEnv('SCORE_CODING_FAKE_CLAUDE_LOGIN', answer)
    expect((await coding.interactiveCommand('one')) !== null, answer).toBe(opens)
  }
})

// RT.CC-2
test('Antigravity has places of its own, and works for the person or an allowed schedule only', async () => {
  addClaude('gem', false, 'antigravity')
  addClaude('gemplanner', true, 'antigravity')
  await reconcileAgents(ingest, await coding.details())
  await full()
  // Claude Code's places are taken, and that is nothing to Antigravity.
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
  for (const id of FIRST) await stop(id)
  await settled()
})
