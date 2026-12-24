import { PersonalCodingRuntimeSchema, type PersonalCodingRuntime } from '@score/contract'
import fc from 'fast-check'
import { beforeEach, expect, test, vi } from 'vitest'
import { reconcileAgents } from '../../src/domain/agents.ts'
import '../helpers/fast-check-seed.ts'
import {
  coding,
  db,
  dir,
  ingest,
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
import { addClaude, handedTurn, turnsOf, type Began } from './personal-helpers.ts'
import {
  openReplies,
  openRuns,
  preflightWithUnits,
  recorder,
  serverLocator,
  trapByName,
  type Recorder,
} from './engines-off-helpers.ts'

// RT.CC-1, RT.CC-2: whatever is done in whatever order, a turn of Claude Code or Antigravity starts only for work it may do,
// and the program is started with no other words than these. The recorder sees every process, also one that named the program
// itself. A switch that an older version stored (RT.CC-6) changes nothing of it.

setupCodingRuntime()

let record: Recorder
const reboot = () => rebootWith({ locator: serverLocator(record) })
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
const RUNTIMES = PersonalCodingRuntimeSchema.options
const isPlanner = (agent: Agent) => agent.endsWith('planner')
let made = 0
/** Each answers how many turns it may start at most. */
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
  signIn: (agent: Agent) =>
    request('GET', `/api/coding-agents/runtimes/${PROGRAMS[agent]}/sign-in?fresh=1`).then(() => 0),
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

const WORDS: Record<PersonalCodingRuntime, string[]> = {
  'claude-code': ['-p', '--version', '--help', 'auth status'],
  antigravity: ['-p', '--version', '--help', 'models'],
}

/** What `meta` may still hold: on, off, or nothing anybody can read. */
const row = fc.constantFrom(
  null,
  '{"on":true,"atOnce":1}',
  '{"on":false,"atOnce":1}',
  '{"on":true}',
  '',
)
const home = fc.record({ 'claude-code': row, antigravity: row })
function storeRow(runtime: PersonalCodingRuntime, value: string | null): void {
  const key = `coding.switch.${runtime}`
  db.sqlite.prepare('DELETE FROM meta WHERE key = ?').run(key)
  if (value !== null)
    db.sqlite.prepare('INSERT INTO meta (key, value) VALUES (?, ?)').run(key, value)
}

test('random restarts and starts, whatever switch is stored: only turns it may do, and those do start', async () => {
  const of = (calls: Call[]) =>
    fc.record({ call: fc.constantFrom(...calls), agent: fc.constantFrom(...AGENTS) })
  const step = fc.oneof({ weight: 4, arbitrary: of(WORK) }, { weight: 3, arbitrary: of(NAMES) })
  await fc.assert(
    fc.asyncProperty(fc.array(step, { minLength: 2, maxLength: 9 }), home, async (steps, homes) => {
      for (const runtime of RUNTIMES) storeRow(runtime, homes[runtime])
      for (const one of steps) {
        record.clear()
        const may = await CALLS[one.call](one.agent)
        const at = JSON.stringify({ homes, steps, one })
        for (const runtime of RUNTIMES) {
          const turns = turnsOf(record, runtime).length
          const its = PROGRAMS[one.agent] === runtime ? may : 0
          // A retry finds nothing to do before the first answer.
          if (one.call === 'retry') expect(turns, at).toBeLessThanOrEqual(its)
          else expect(turns, at).toBe(its)
          for (const [, ...args] of record.started().filter(([name]) => name === runtime))
            expect(WORDS[runtime], at).toContain(args[0] === 'auth' ? args.join(' ') : args[0])
        }
      }
    }),
    { numRuns: 40 },
  )
}, 240_000)
