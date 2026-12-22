import fc from 'fast-check'
import { beforeEach, expect, test, vi } from 'vitest'
import { CliLocator } from '../../src/runtimes/coding/cli.ts'
import {
  coding,
  db,
  dir,
  makeRoom,
  rebootWith,
  replies,
  request,
  roomId,
  runRow,
  say,
  setEnv,
  setupCodingRuntime,
  style,
  workspace,
} from './coding-runtime-helpers.ts'
import {
  nothingTurnedOff,
  openReplies,
  openRuns,
  preflightWithUnits,
  recorder,
  seedAgents,
  serverLocator,
  trapByName,
  type Recorder,
} from './engines-off-helpers.ts'

// RT.E1: whatever is asked, in whatever order, the recorder never sees claude-code or antigravity and nothing stays open.

setupCodingRuntime()

let record: Recorder
beforeEach(async () => {
  record = recorder(dir)
  setEnv('PATH', `${trapByName(dir, record)}:${process.env['PATH']}`)
  await rebootWith({ locator: serverLocator(record) })
  await seedAgents()
  await makeRoom()
})

const AGENTS = ['coder', 'agy1', 'dex'] as const
type Agent = (typeof AGENTS)[number]
const runtimeOf = { coder: 'claude-code', agy1: 'antigravity', dex: 'codex' } as const

const settle = () =>
  vi.waitFor(
    () => {
      expect(openRuns()).toEqual([])
      expect(openReplies()).toEqual([])
    },
    { timeout: 20_000, interval: 25 },
  )

const chat = async (agent: Agent) => {
  await say(`@${agent} please do it`)
  await settle()
}

let openRun = 0
const CALLS = {
  chat,
  retry: async (agent: Agent) => {
    const last = () =>
      replies().findLast((reply) => reply.author.kind === 'agent' && reply.author.agentId === agent)
    if (!last()) await chat(agent)
    await request('POST', `/api/rooms/${roomId}/messages/${last()!.id}/retry`)
    await settle()
  },
  // A run left open by the last process: the restarted server must end it without starting anything.
  restart: async (agent: Agent) => {
    const id = `open-${++openRun}`
    const now = new Date().toISOString()
    db.sqlite
      .prepare(
        `INSERT INTO runs (id, profile, origin, score_turn_id, status, model, started_at, updated_at, runtime)
         VALUES (?, ?, 'score', ?, 'running', NULL, ?, ?, ?)`,
      )
      .run(id, agent, `turn-${id}`, now, now, runtimeOf[agent])
    await rebootWith({ locator: serverLocator(record) })
    await coding.recover()
    expect(runRow(id).status).not.toBe('running')
  },
  create: (agent: Agent) =>
    request('POST', '/api/coding-agents', {
      id: `new-${agent}-${++openRun}`,
      name: 'New',
      runtime: runtimeOf[agent],
      workspace,
      style,
      permission: 'read-only',
      acknowledgeReads: true,
    }),
  list: () => request('GET', '/api/coding-agents'),
  runtimes: () => request('GET', '/api/coding-agents/runtimes'),
  models: (agent: Agent) => coding.models(runtimeOf[agent], true),
  quota: (agent: Agent) => request('GET', `/api/coding-agents/${agent}/quota`),
  usage: (agent: Agent) => coding.usage(runtimeOf[agent]).catch(() => null),
  refresh: () => coding.quotaSource().refresh(),
  live: async (agent: Agent) => {
    const command = await coding.interactiveCommand(agent)
    // Nothing is run here, so the answer itself is the claim.
    if (agent !== 'dex') expect(command).toBeNull()
  },
  preflight: preflightWithUnits,
}
type Call = keyof typeof CALLS
const NAMES = Object.keys(CALLS) as Call[]

/** Recovery ends an open run from stored rows: it asks the locator nothing, so it can start nothing. */
const STORED_ONLY: Call[] = ['restart']
/** Only Antigravity reports usage and quota by running its CLI, so their control asks about it (and is refused). */
const ANTIGRAVITY_ONLY: Call[] = ['usage', 'refresh', 'quota']

// The control: without it a call that silently stopped reaching the locator would make the property pass for nothing.
// The spy is on the prototype: a restart builds a new locator.
test.each(NAMES)('the %s call reaches the locator', async (call) => {
  const agent = ANTIGRAVITY_ONLY.includes(call) ? 'agy1' : 'dex'
  const asked: string[] = []
  if (call === 'retry') await chat(agent)
  coding.locator.invalidate()
  const offers = CliLocator.prototype.offers
  vi.spyOn(CliLocator.prototype, 'offers').mockImplementation(function (this: CliLocator, driver) {
    asked.push(driver.runtime)
    return offers.call(this, driver)
  })
  await CALLS[call](agent)
  await settle()
  expect(asked.includes(runtimeOf[agent])).toBe(!STORED_ONLY.includes(call))
  nothingTurnedOff(record)
})

test('random orders of calls never start a turned-off CLI', async () => {
  const step = fc.record({ call: fc.constantFrom(...NAMES), agent: fc.constantFrom(...AGENTS) })
  await fc.assert(
    fc.asyncProperty(fc.array(step, { minLength: 1, maxLength: 8 }), async (steps) => {
      record.clear()
      for (const { call, agent } of steps) await CALLS[call](agent)
      await settle()
      nothingTurnedOff(record)
    }),
    { numRuns: 20 },
  )
}, 180_000)
