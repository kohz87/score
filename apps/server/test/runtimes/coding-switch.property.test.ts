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

// RT.CC-1: whatever is done in whatever order, Claude Code's program is started only while its switch is on, and a turn of
// it only for work it may do. The recorder sees every process, also one that named the program itself.

setupCodingRuntime()

let record: Recorder
const reboot = () => rebootWith({ locator: switchedLocator(record) })
beforeEach(async () => {
  record = recorder(dir)
  setEnv('PATH', `${trapByName(dir, record)}:${process.env['PATH']}`)
  await reboot()
  addClaude('coder')
  addClaude('planner', true)
  await reconcileAgents(ingest, await coding.details())
  await makeRoom()
})

const settle = () =>
  vi.waitFor(
    () => {
      expect(openRuns()).toEqual([])
      expect(openReplies()).toEqual([])
    },
    { timeout: 20_000, interval: 10 },
  )

const AGENTS = ['coder', 'planner'] as const
type Agent = (typeof AGENTS)[number]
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
  return began === 'person' || (began === 'schedule' && agent === 'planner') ? 1 : 0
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
  models: () => coding.models('claude-code').then(() => 0),
  live: (agent: Agent) => coding.interactiveCommand(agent).then(() => 0),
  preflight: (agent: Agent) => preflightWithUnits(agent).then(() => 0),
  create: () =>
    request('POST', '/api/coding-agents', {
      ...{ id: `new-${++made}`, name: 'New', runtime: 'claude-code', workspace, style },
      acknowledgeReads: true,
    }).then(() => 0),
}
type Call = keyof typeof CALLS
const NAMES = Object.keys(CALLS) as Call[]

test('random switches, restarts and starts: never a process while it is off, never a turn it may not do', async () => {
  const step = fc.oneof(
    { weight: 2, arbitrary: fc.record({ on: fc.boolean() }) },
    {
      weight: 5,
      arbitrary: fc.record({
        call: fc.constantFrom(...NAMES),
        agent: fc.constantFrom(...AGENTS),
      }),
    },
  )
  let turns = 0
  await fc.assert(
    fc.asyncProperty(fc.array(step, { minLength: 2, maxLength: 9 }), async (steps) => {
      flip({ on: false })
      let on = false
      for (const one of steps) {
        if ('on' in one) {
          on = one.on
          flip({ on })
          continue
        }
        record.clear()
        const may = await CALLS[one.call](one.agent)
        const at = JSON.stringify({ steps, one, on })
        const started = record.started().filter(([runtime]) => runtime !== 'codex')
        if (!on) expect(started, at).toEqual([])
        expect(turnsOf(record).length, at).toBeLessThanOrEqual(may)
        // The question for the sign-in state is the only other word it is ever started with.
        for (const [, ...args] of started)
          expect(['-p', '--version', '--help', 'auth status'], at).toContain(
            args[0] === 'auth' ? args.join(' ') : args[0],
          )
        turns += turnsOf(record).length
      }
    }),
    { numRuns: 25 },
  )
  // Without this the property could hold because nothing ever starts.
  expect(turns).toBeGreaterThan(0)
}, 240_000)

test('switched off at any moment of a turn: a program started after that is none', async () => {
  await fc.assert(
    fc.asyncProperty(fc.integer({ min: 0, max: 120 }), async (ms) => {
      flip({ on: true })
      const text = `@coder please do it ${ms}`
      const sent = say(text)
      await new Promise((resolve) => setTimeout(resolve, ms))
      flip({ on: false })
      // In the same step as the switch: what is started from here on breaks the rule.
      const before = launches
      await sent
      await settle()
      expect(launches).toBe(before)
    }),
    { numRuns: 25 },
  )
}, 240_000)
