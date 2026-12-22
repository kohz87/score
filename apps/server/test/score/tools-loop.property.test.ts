import fc from 'fast-check'
import { expect, test } from 'vitest'
import type { FakeStep } from '../../src/runtimes/score/fake-provider.ts'
import { closeAll, copyOf, engineSuite, rows } from './engine-helpers.ts'
import { tick } from './gate-helpers.ts'
import {
  checkSeen,
  nothingOpen,
  shell,
  step,
  toolsWorld,
  type ToolsWorld,
} from './tools-loop-helpers.ts'

// 13 #7, #9 and #12, whole: a turn with tools, its person, Stop and a crash, and what a restarted server makes of it.

engineSuite()

const ENDS = `
  CREATE TABLE seen_ends (run_id TEXT, status TEXT);
  CREATE TRIGGER seen_end AFTER UPDATE OF status ON runs
    WHEN NEW.status NOT IN ('queued', 'running', 'waiting_for_approval') BEGIN
    INSERT INTO seen_ends VALUES (NEW.id, NEW.status);
  END;
  CREATE TABLE seen_moves (move TEXT);
  CREATE TRIGGER seen_move AFTER UPDATE OF status ON runs WHEN NEW.status != OLD.status BEGIN
    INSERT INTO seen_moves VALUES (OLD.status || ' ' || NEW.status);
  END;`
/** `docs/invariants/server-contract.md` 14, by what the database saw: the one two-way pair, and ends that stay. */
const MOVE = /^(running waiting_for_approval|waiting_for_approval running|(running|waiting_for_approval) (completed|failed|cancelled|interrupted))$/ // prettier-ignore

const COMMANDS = [
  'ls',
  'ls',
  'wait',
  'boom',
  'hang',
  'rm -rf a',
  'rm -rf b',
  'rm -rf b',
  'nonsense',
] as const
interface Planned {
  text: string
  before: FakeStep | null
  calls: (typeof COMMANDS)[number][]
}
const planned: fc.Arbitrary<Planned> = fc.record({
  text: fc.constantFrom('', 'I will look. ', 'Now this.'),
  before: fc.option(
    fc.constantFrom<FakeStep>({ fail: 'overloaded' }, { cut: true }, { fail: 'rate_limit' }),
    { freq: 4 },
  ),
  calls: fc.array(fc.constantFrom(...COMMANDS), { minLength: 1, maxLength: 4 }),
})
const answers = fc.array(
  fc.constantFrom('once', 'once', 'once', 'session', 'deny', 'nobody' as const),
  { minLength: 6, maxLength: 6 },
)

/** Plays the plan, one entry per step; an error before a step comes once. */
function scriptOf(plan: readonly Planned[]): (n: number) => readonly FakeStep[] {
  const left = plan.flatMap(({ text, before, calls }, s) => [
    ...(before ? [[before]] : []),
    step(
      text,
      ...calls.map((command, c) =>
        command === 'nonsense'
          ? { callId: `v${s}-${c}`, name: c % 2 ? 'shell' : 'no_such_tool', args: 'not an object' }
          : shell(command, `v${s}-${c}`),
      ),
    ),
  ])
  return () => left.shift() ?? step('Done.')
}

/** Moves the world on until the run is over: the person answers in the order given, and time passes when nothing happens. */
async function live(world: ToolsWorld, runId: string, person: string[], stopAt: () => boolean) {
  let stopping: ReturnType<ToolsWorld['stop']> | undefined
  const answered = new Set<unknown>()
  for (let round = 0; !world.isOver(runId); round += 1) {
    if (round > 3000) throw new Error('The turn hangs')
    await tick(1)
    const hangs = world.seen.at(-1)
    if (stopping) continue
    if (stopAt() || (hangs?.what === 'start' && hangs.command === 'hang')) {
      stopping = world.stop(runId)
      continue
    }
    const card = world.pending().find((each) => !answered.has(each['id']))
    if (card) {
      answered.add(card['id'])
      const choice = person.shift() ?? 'once'
      if (choice === 'nobody') world.clock.time += 3_600_001
      else {
        await world.gate.decide(String(card['id']), choice as 'once')
        await world.gate.outbox.runOnce()
      }
      if (choice === 'nobody') await world.gate.falseWake(String(card['id']))
      continue
    }
    // Only the wait before another try is as short as this.
    if (
      round % 12 === 11 &&
      rows(world.db, "SELECT 1 FROM model_calls WHERE outcome = 'started'").length === 0
    )
      world.clock.step()
  }
  return stopping
}

const everything = (db: ToolsWorld['db']) =>
  ['runs', 'model_calls', 'score_entries', 'messages', 'message_runs', 'score_tool_runs', 'tool_calls', 'approvals', 'score_sandboxes']
    .map((table) => rows(db, `SELECT * FROM ${table}`)) // prettier-ignore

const reached = { points: 0, crashed: 0, tools: 0, cutTools: 0, waiting: 0, stopped: 0, asked: 0 }

/** One turn; `crashAt` is the number of the point where the server is gone. Answers how many points there were. */
async function playOne(
  plan: Planned[],
  person: string[],
  crashAt: number | null,
  stopAt: number | null,
): Promise<number> {
  let points = 0
  let crash: { made: ReturnType<typeof copyOf>; seen: ToolsWorld['seen'] } | undefined
  const point = () => {
    const { world: now } = first
    if (points++ === crashAt && now) crash = { made: copyOf(now.db), seen: [...now.seen] }
  }
  const first: { world?: ToolsWorld } = {}
  const made = copyOf()
  made.db.sqlite.exec(ENDS)
  const world = (first.world = toolsWorld({ made, script: scriptOf(plan), point }))
  const runId = await world.start()
  const stopping = await live(world, runId, [...person], () => stopAt !== null && points > stopAt)
  if (stopping) {
    reached.stopped += 1
    expect(['stopped', 'not_running']).toContain(stopping)
  }
  await tick(4)
  checkSeen(world.seen, world.wrong)
  nothingOpen(world.db)
  expect(rows(world.db, 'SELECT run_id FROM seen_ends')).toEqual([{ run_id: runId }])
  reached.tools += world.starts().length
  reached.asked += rows(world.db, 'SELECT 1 FROM approvals').length

  // The next server, on the disk as it was at the crash, or after the end.
  if (crash) reached.crashed += 1
  const { made: disk, seen } = crash ?? { made: copyOf(world.db), seen: [...world.seen] }
  const cut = rows(disk.db, "SELECT request_id FROM score_tool_runs WHERE state = 'started'")
  reached.cutTools += cut.length
  reached.waiting += rows(
    disk.db,
    "SELECT 1 FROM runs WHERE status = 'waiting_for_approval'",
  ).length
  const next = toolsWorld({ made: disk, script: () => step('Hi again.') })
  await next.engine.recover()
  nothingOpen(disk.db)
  for (const { request_id } of cut)
    expect(rows(disk.db, 'SELECT state FROM score_tool_runs WHERE request_id = ?', String(request_id))) // prettier-ignore
      .toEqual([{ state: 'unknown' }])
  const settled = everything(disk.db)
  await next.engine.recover()
  expect(everything(disk.db)).toEqual(settled)
  const second = await next.start()
  await next.over(second)
  const { status, error } = rows(disk.db, 'SELECT * FROM runs WHERE id = ?', second)[0]!
  expect([status, error, next.errors]).toEqual(['completed', null, []])
  // No tool of the first turn is started again, and the request knows about each that was.
  checkSeen([...seen, ...next.seen], next.wrong)
  expect(next.starts()).toEqual([])
  const rowsOf = rows(disk.db, 'SELECT request_id FROM score_tool_runs').map(
    (row) => row['request_id'],
  )
  for (const each of seen) if (each.what === 'start') expect(rowsOf).toContain(each.id)
  const ends = rows(disk.db, 'SELECT run_id, count(*) AS n FROM seen_ends GROUP BY run_id')
  expect(ends.every((row) => row['n'] === 1)).toBe(true)
  for (const { move } of rows(disk.db, 'SELECT move FROM seen_moves')) expect(move).toMatch(MOVE)
  await tick(2)
  await closeAll()
  return points
}

test('13 #7, #9, #12: one turn, with a crash at every point where something was stored or done', async () => {
  const plan: Planned[] = [
    { text: 'I will look. ', before: { fail: 'overloaded' }, calls: ['ls', 'rm -rf a'] },
    { text: '', before: null, calls: ['rm -rf b', 'nonsense', 'boom'] },
  ]
  const person = ['once', 'deny']
  const all = await playOne(plan, person, null, null)
  expect(all).toBeGreaterThan(25)
  for (let at = 0; at < all; at += 1) await playOne(plan, person, at, null)
  expect(reached.crashed).toBeGreaterThan(all - 5)
  // One of them fell while a tool ran, and one while a card was open.
  expect(Math.min(reached.cutTools, reached.waiting)).toBeGreaterThan(1)
}, 60_000)

test('13 #7, #9, #12: random turns, answers, Stops and crashes', async () => {
  for (const key of Object.keys(reached) as (keyof typeof reached)[]) reached[key] = 0
  await fc.assert(
    fc.asyncProperty(
      fc.array(planned, { minLength: 1, maxLength: 4 }),
      answers,
      fc.option(fc.nat({ max: 60 }), { freq: 4 }),
      fc.option(fc.nat({ max: 60 }), { freq: 2 }),
      async (plan, person, crashAt, stopAt) => {
        await playOne(plan, person, crashAt, stopAt)
      },
    ),
    { numRuns: 150 },
  )
  // Not a proof about nothing.
  expect(reached.tools).toBeGreaterThan(150)
  for (const some of [
    reached.crashed,
    reached.stopped,
    reached.asked,
    reached.cutTools,
    reached.waiting,
  ])
    expect(some).toBeGreaterThan(2)
}, 60_000)
