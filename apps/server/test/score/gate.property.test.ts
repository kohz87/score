import type { ApprovalChoice } from '@score/contract'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { closeRunApprovals } from '../../src/domain/approval-runs.ts'
import { ApprovalDeliveryError } from '../../src/domain/engine/approval-delivery-error.ts'
import { callDigest } from '../../src/runtimes/score/tools/digest.ts'
import { closeAll, copyOf, engineSuite, rows, type Row } from './engine-helpers.ts'
import { DOCKER, gateOn, openRun, tick, type GateWorld } from './gate-helpers.ts'

// 13 #9: whatever happens in whatever order, a tool starts only on a committed decision for exactly this call. A trigger of
// the test's own writes down what the settings were in the very transaction of each start.

engineSuite()

const COMMANDS = ['ls', 'rm -rf build', 'rm -rf dist', 'git push --force'] as const
const NEVER = 'rm -rf dist'
const FORCE = 'git push --force'
const digestOf = (command: string) =>
  callDigest({ tool: 'shell', command, timeoutMs: 120_000 }, DOCKER)

const step = fc.oneof(
  { weight: 4, arbitrary: fc.record({ do: fc.constant('ask'), which: fc.nat(3) }) },
  {
    weight: 5,
    arbitrary: fc.record({
      do: fc.constant('decide'),
      choice: fc.constantFrom<ApprovalChoice>('once', 'once', 'session', 'deny'),
    }),
  },
  { weight: 3, arbitrary: fc.record({ do: fc.constant('deliver') }) },
  // The way a card is usually answered, whole: without it few cases get as far as a start.
  {
    weight: 9,
    arbitrary: fc.record({
      do: fc.constant('answer'),
      choice: fc.constantFrom<ApprovalChoice>('once', 'session', 'deny'),
    }),
  },
  {
    weight: 4,
    arbitrary: fc.record({
      do: fc.constantFrom('settle', 'settle', 'place', 'wake', 'change', 'flaky'),
    }),
  },
  { weight: 1, arbitrary: fc.record({ do: fc.constantFrom('expire', 'end', 'stop', 'crash') }) },
  {
    weight: 1,
    arbitrary: fc.record({
      do: fc.constant('rules'),
      mode: fc.constantFrom('manual', 'smart', 'off'),
      never: fc.boolean(),
      network: fc.constantFrom(false, false, false, true),
    }),
  },
)
type Step = { do: string; which?: number; choice?: ApprovalChoice } & {
  mode?: string
  never?: boolean
  network?: boolean
}

const WATCH = `
  CREATE TABLE IF NOT EXISTS seen_starts (request_id TEXT, run TEXT, mode TEXT, never TEXT, network INTEGER,
    status TEXT, choice TEXT, by TEXT, digest TEXT, delivery TEXT, closed TEXT, live_grant INTEGER);
  CREATE TRIGGER IF NOT EXISTS seen_start AFTER INSERT ON score_tool_runs BEGIN
    INSERT INTO seen_starts SELECT NEW.request_id,
      (SELECT status FROM runs WHERE id = NEW.run_id),
      (SELECT mode FROM team_rules), (SELECT never FROM team_rules),
      (SELECT network FROM agent_profiles WHERE id = 'builder'),
      a.status, a.decision_choice, a.decision_by, a.command_digest,
      (SELECT state FROM approval_deliveries WHERE approval_id = a.id), a.closed_reason,
      (SELECT count(*) FROM score_grants WHERE approval_id = a.id AND ended_at IS NULL)
      FROM (SELECT 1) LEFT JOIN approvals a ON a.id = NEW.approval_id;
  END;`

let approved = 0
let granted = 0

async function play(steps: readonly Step[]): Promise<void> {
  let places: (() => void)[] = []
  const boot = (made: ReturnType<typeof copyOf>, clock?: GateWorld['clock']) =>
    gateOn(made, {
      ...(clock ? { clock } : {}),
      resume: () => new Promise((resolve) => places.push(resolve)),
    })
  let world = boot(copyOf())
  world.db.sqlite.exec(WATCH)
  world.setMode('manual')
  const run = openRun(world.db, 'r')
  const commands = new Map<string, string>()
  let held: { command: string }[] = []
  let count = 0
  let overAt: number | null = null
  const starts = () => world.toolRows().length

  for (const action of steps) {
    const last = world.cards().at(-1)
    if (action.do === 'ask') {
      const args = { command: COMMANDS[action.which!]! as string }
      commands.set(`r:${(count += 1)}:1`, args.command)
      held.push(args)
      void world.ask(run, 'shell', args, { step: count })
    } else if (action.do === 'decide' && last)
      await world.decide(String(last['id']), action.choice!)
    else if (action.do === 'answer') {
      await tick(4)
      await world.answer(action.choice!)
      for (const give of places.splice(0)) give()
      await tick(4)
    } else if (action.do === 'deliver') await world.outbox.runOnce()
    else if (action.do === 'flaky') {
      // The answer reaches the gate, and saying so fails: the outbox sends it once more.
      const deliver = world.engine.deliver
      world.engine.deliver = async (req) => {
        world.engine.deliver = deliver
        await deliver(req)
        throw new ApprovalDeliveryError('lost', true, true)
      }
    } else if (action.do === 'settle') {
      await tick(4)
      world.clock.time += 1000
    } else if (action.do === 'place') for (const give of places.splice(0)) give()
    else if (action.do === 'wake' && last) await world.falseWake(String(last['id']))
    else if (action.do === 'change') for (const args of held) args.command = 'rm -rf /work'
    else if (action.do === 'expire') world.clock.step()
    else if (action.do === 'rules') {
      world.setMode(action.mode as 'manual', action.never ? [NEVER] : [])
      world.db.sqlite
        .prepare("UPDATE agent_profiles SET network = ? WHERE id = 'builder'")
        .run(Number(action.network))
    } else if (action.do === 'end' && overAt === null) {
      world.db.sqlite.exec("UPDATE runs SET status = 'completed'")
      overAt = starts()
    } else if (action.do === 'stop' && overAt === null) {
      world.gate.close('r')
      overAt = starts()
      await world.ingest.submit({
        source: 'test',
        identity: 'stop',
        apply: ({ sqlite, now }) => closeRunApprovals(sqlite, 'r', now),
      })
    } else if (action.do === 'crash' && overAt === null) {
      const { clock } = world
      // What the old process still does happens to a database nobody reads again.
      places = []
      held = []
      world = boot(copyOf(world.db), clock)
      await world.outbox.start()
      await world.outbox.stop()
      world = boot({ db: world.db, ingest: world.ingest }, clock)
    }
  }
  for (let i = 0; i < 3; i += 1) {
    await tick(4)
    for (const give of places.splice(0)) give()
  }
  await tick(4)

  if (overAt !== null) expect(starts()).toBe(overAt)
  const tools = world.toolRows()
  const seen = rows(world.db, 'SELECT * FROM seen_starts')
  // What was handed out has its row, and nothing twice (over a crash, the row is what counts).
  expect(new Set(tools.map((row) => row['request_id'])).size).toBe(tools.length)
  expect(new Set(world.started).size).toBe(world.started.length)
  for (const id of world.started) expect(tools.map((row) => row['request_id'])).toContain(id)
  const usedOnce = tools.filter((row) => row['allowed_by'] === 'approval')
  expect(new Set(usedOnce.map((row) => row['approval_id'])).size).toBe(usedOnce.length)
  expect(world.hermesCalls.filter((call) => call.method === 'deliverDecision')).toEqual([])
  tools.forEach((tool, i) => check(tool, seen[i]!, commands.get(String(tool['request_id']))!))
}

function check(tool: Row, then: Row, command: string): void {
  expect(tool['request_id']).toBe(then['request_id'])
  expect(tool['digest']).toBe(digestOf(command))
  expect(['running', 'waiting_for_approval', 'queued']).toContain(then['run'])
  expect(then['network']).toBe(0)
  if (command === NEVER) expect(then['never']).toBe('[]')
  if (command === 'ls') return expect(tool['allowed_by']).toBe('table')
  if (tool['allowed_by'] === 'off') {
    expect([then['mode'], command === FORCE]).toEqual(['off', false])
    return
  }
  expect(then).toMatchObject({ status: 'approved', by: 'you', delivery: 'applied', closed: null })
  if (tool['allowed_by'] === 'approval') {
    approved += 1
    expect(['once', 'session']).toContain(then['choice'])
    expect(then['digest']).toBe(digestOf(command))
  } else {
    granted += 1
    expect(tool['allowed_by']).toBe('grant')
    expect(then).toMatchObject({ choice: 'session', live_grant: 1 })
    if (command === FORCE) expect(then['digest']).toBe(digestOf(command))
  }
}

test('13 #9: in any order of events, no tool starts without a committed “yes” for the same digest', async () => {
  await fc.assert(
    fc.asyncProperty(fc.array(step, { minLength: 3, maxLength: 28 }), async (steps) => {
      try {
        await play(steps as Step[])
      } finally {
        await closeAll()
      }
    }),
    { numRuns: 300 },
  )
  // Not a proof about nothing.
  expect(approved).toBeGreaterThan(50)
  expect(granted).toBeGreaterThan(5)
}, 60_000)

test('R3-7a: a wake decides nothing, however many and whenever they come', async () => {
  await fc.assert(
    fc.asyncProperty(fc.array(fc.boolean(), { minLength: 1, maxLength: 12 }), async (when) => {
      const world = gateOn()
      let ended = false
      const asked = world.shell(openRun(world.db, 'r'), COMMANDS[1])
      void asked.then(() => (ended = true))
      await tick(4)
      const id = String(world.cards()[0]!['id'])
      for (const elsewhere of when) {
        // Also a wake that comes from an answer that isn't delivered yet.
        if (elsewhere) await world.decide(id, 'once')
        else await world.falseWake(id)
        await tick(2)
      }
      expect([ended, world.toolRows()]).toEqual([false, []])
      await closeAll()
    }),
    { numRuns: 25 },
  )
})
