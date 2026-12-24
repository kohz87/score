import { SwitchedCodingRuntimeSchema, type SwitchedCodingRuntime } from '@score/contract'
import fc from 'fast-check'
import { beforeEach, expect, test, vi } from 'vitest'
import { reconcileAgents } from '../../src/domain/agents.ts'
import '../helpers/fast-check-seed.ts'
import {
  coding,
  db,
  dir,
  ingest,
  launches,
  makeRoom,
  rebootWith,
  replies,
  request,
  roomId,
  say,
  setEnv,
  setupCodingRuntime,
  style,
  workspace,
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
  preflightWithUnits,
  recorder,
  trapByName,
  type Recorder,
} from './engines-off-helpers.ts'

// RT.CC-1, RT.CC-2: whatever is done in whatever order, the program of Claude Code or Antigravity is started only while its
// own switch is on, and a turn of it only for work it may do. The recorder sees every process, also one that named the program itself.

setupCodingRuntime()

let record: Recorder
const reboot = () => rebootWith({ locator: switchedLocator(record) })
beforeEach(async () => {
  record = recorder(dir)
  setEnv('PATH', `${trapByName(dir, record)}:${process.env['PATH']}`)
  await reboot()
  addClaude('coder')
  addClaude('planner', true)
  addClaude('gem', false, 'antigravity')
  addClaude('gemplanner', true, 'antigravity')
  await reconcileAgents(ingest, await coding.details())
  await makeRoom()
})

const settle = () =>
  vi.waitFor(
    () => {
      // The made-up Hermes agents get work of their own after two and a half minutes.
      expect(openRuns().filter(({ profile }) => Object.hasOwn(PROGRAMS, profile))).toEqual([])
      expect(openReplies()).toEqual([])
    },
    { timeout: 20_000, interval: 10 },
  )

const PROGRAMS = {
  coder: 'claude-code',
  planner: 'claude-code',
  gem: 'antigravity',
  gemplanner: 'antigravity',
} as const
type Agent = keyof typeof PROGRAMS
const AGENTS = Object.keys(PROGRAMS) as Agent[]
const RUNTIMES = SwitchedCodingRuntimeSchema.options
const isPlanner = (agent: Agent) => agent.endsWith('planner')
let made = 0
/** Each answers how many turns it may start at most while the switch is on. */
const handed = (began: Began) => async (agent: Agent) => {
  const turnId = handedTurn(agent, began)
  const refused = await coding.startRun({ agentId: agent, input: 'go on', turnId }).then(
    () => false,
    () => true,
  )
  // Nobody dispatches here, so a refused turn is taken out of the queue by hand.
  if (refused)
    db.sqlite.prepare("UPDATE message_runs SET state = 'failed' WHERE turn_id = ?").run(turnId)
  await settle()
  return began === 'person' || (began === 'schedule' && isPlanner(agent)) ? 1 : 0
}
const CALLS = {
  chat: async (agent: Agent) => {
    await say(`@${agent} please do it`)
    await settle()
    return 1
  },
  retry: async (agent: Agent) => {
    const last = replies().findLast(
      (reply) => reply.author.kind === 'agent' && reply.author.agentId === agent,
    )
    if (last) await request('POST', `/api/rooms/${roomId}/messages/${last.id}/retry`)
    await settle()
    return 1
  },
  job: handed('person'),
  schedule: handed('schedule'),
  trigger: handed('trigger'),
  task: handed('task'),
  app: handed('app'),
  restart: async () => {
    await reboot()
    await coding.recover()
    return 0
  },
  list: () => request('GET', '/api/coding-agents').then(() => 0),
  runtimes: () => request('GET', '/api/coding-agents/runtimes').then(() => 0),
  switches: () => request('GET', '/api/coding-agents/switches?fresh=1').then(() => 0),
  models: (agent: Agent) => coding.models(PROGRAMS[agent], true).then(() => 0),
  limits: (agent: Agent) =>
    coding.quotaOfRuntime(PROGRAMS[agent]).then(
      () => 0,
      () => 0,
    ),
  live: (agent: Agent) => coding.interactiveCommand(agent).then(() => 0),
  preflight: (agent: Agent) => preflightWithUnits(agent).then(() => 0),
  create: (agent: Agent) =>
    request('POST', '/api/coding-agents', {
      ...{ id: `new-${++made}`, name: 'New', runtime: PROGRAMS[agent], workspace, style },
      acknowledgeReads: true,
    }).then(() => 0),
}
type Call = keyof typeof CALLS
const NAMES = Object.keys(CALLS) as Call[]
const WORK: Call[] = ['chat', 'retry', 'job', 'schedule', 'trigger', 'task', 'app']

const WORDS: Record<SwitchedCodingRuntime, string[]> = {
  'claude-code': ['-p', '--version', '--help', 'auth status'],
  antigravity: ['-p', '--version', '--help', 'models'],
}

const row = fc.constantFrom(
  { row: null, on: true },
  { row: '{"on":true,"atOnce":1}', on: true },
  { row: '{"on":false,"atOnce":1}', on: false },
  { row: '{"on":true}', on: false },
  { row: '', on: false },
)
const home = fc.record({ 'claude-code': row, antigravity: row })
function storeRow(runtime: SwitchedCodingRuntime, value: string | null): void {
  const key = `coding.switch.${runtime}`
  db.sqlite.prepare('DELETE FROM meta WHERE key = ?').run(key)
  if (value !== null)
    db.sqlite.prepare('INSERT INTO meta (key, value) VALUES (?, ?)').run(key, value)
  coding.switched(runtime)
}

test('random switches, restarts and starts: never a process while it is off, never a turn it may not do', async () => {
  const of = (calls: Call[]) =>
    fc.record({ call: fc.constantFrom(...calls), agent: fc.constantFrom(...AGENTS) })
  const step = fc.oneof(
    {
      weight: 3,
      arbitrary: fc.record({
        on: fc.constantFrom(true, true, false, undefined),
        runtime: fc.constantFrom(...RUNTIMES),
      }),
    },
    { weight: 4, arbitrary: of(WORK) },
    { weight: 3, arbitrary: of(NAMES) },
  )
  const turns = { 'claude-code': 0, antigravity: 0 }
  await fc.assert(
    fc.asyncProperty(fc.array(step, { minLength: 2, maxLength: 9 }), home, async (steps, homes) => {
      // A home begins with any row: none, one a person left, or one that nobody can read (RT.CC-5).
      const on = { 'claude-code': false, antigravity: false }
      for (const runtime of RUNTIMES) {
        on[runtime] = homes[runtime].on
        storeRow(runtime, homes[runtime].row)
      }
      for (const one of steps) {
        if ('on' in one) {
          // The number alone never turns one on or off.
          if (one.on === undefined) flip({ atOnce: 1 }, one.runtime)
          else flip({ on: (on[one.runtime] = one.on) }, one.runtime)
          continue
        }
        record.clear()
        const may = await CALLS[one.call](one.agent)
        const at = JSON.stringify({ homes, steps, one, on })
        const started = record.started().filter(([runtime]) => runtime !== 'codex')
        for (const runtime of RUNTIMES) {
          const its = started.filter(([of]) => of === runtime)
          if (!on[runtime]) expect(its, at).toEqual([])
          expect(turnsOf(record, runtime).length, at).toBeLessThanOrEqual(
            PROGRAMS[one.agent] === runtime ? may : 0,
          )
          // The only other words it is ever started with.
          for (const [, ...args] of its)
            expect(WORDS[runtime], at).toContain(args[0] === 'auth' ? args.join(' ') : args[0])
          turns[runtime] += turnsOf(record, runtime).length
        }
      }
    }),
    { numRuns: 40 },
  )
  // Without this the property could hold because nothing ever starts.
  for (const runtime of RUNTIMES) expect(turns[runtime], runtime).toBeGreaterThan(0)
}, 240_000)

test.each([
  ['coder', 'claude-code'],
  ['gem', 'antigravity'],
] as const)(
  '%s switched off at any moment of a turn: a program started after that is none',
  async (agent, runtime) => {
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 0, max: 120 }), async (ms) => {
        flip({ on: true }, runtime)
        const text = `@${agent} please do it ${ms}`
        const sent = say(text)
        await new Promise((resolve) => setTimeout(resolve, ms))
        flip({ on: false }, runtime)
        // In the same step as the switch: what is started from here on breaks the rule.
        const before = launches
        await sent
        await settle()
        expect(launches).toBe(before)
      }),
      { numRuns: 25 },
    )
  },
  240_000,
)
