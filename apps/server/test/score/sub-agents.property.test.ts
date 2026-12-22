import fc from 'fast-check'
import { expect, test } from 'vitest'
import type { FakeStep } from '../../src/runtimes/score/fake-provider.ts'
import { chatTexts, closeAll, copyOf, engineSuite, rows, runRow } from './engine-helpers.ts'
import { tick } from './gate-helpers.ts'
import { checkHelpers, delegate, helpersWorld, isHelper, resultsOf } from './sub-agents-helpers.ts'
import { nothingOpen, shell, step, type Seen, type ToolsWorld } from './tools-loop-helpers.ts'

// The property of tools-loop.property.test.ts once more, with helpers side by side: cards, errors, Stop and a crash wherever
// something was stored or done, and what a restarted server makes of it.

engineSuite()

const ENDS = `
  CREATE TABLE seen_ends (run_id TEXT);
  CREATE TRIGGER seen_end AFTER UPDATE OF status ON runs
    WHEN NEW.status NOT IN ('queued', 'running', 'waiting_for_approval') BEGIN
    INSERT INTO seen_ends VALUES (NEW.id);
  END;`
/** Whatever a helper says holds this, so it can be found where it must not be. */
const THEIRS = 'HELPER-WORDS'
const COMMANDS = ['ls', 'ls', 'wait', 'boom', 'rm -rf a', 'rm -rf b', 'deeper'] as const
interface Planned {
  before: FakeStep | null
  calls: (typeof COMMANDS)[number][]
}
const planned: fc.Arbitrary<Planned> = fc.record({
  before: fc.option(
    fc.constantFrom<FakeStep>({ fail: 'overloaded' }, { cut: true }, { fail: 'auth' }),
    { freq: 5 },
  ),
  calls: fc.array(fc.constantFrom(...COMMANDS), { minLength: 1, maxLength: 3 }),
})
const helper = fc.array(planned, { maxLength: 2 })
const choice = fc.constantFrom('once', 'once', 'session', 'deny')

const stepsOf = (plan: readonly Planned[]) =>
  plan.flatMap(({ before, calls }, s) => [
    ...(before ? [[before]] : []),
    step(
      `${THEIRS} ${s}. `,
      ...calls.map((command, c) =>
        // A helper that wants helpers.
        command === 'deeper' ? delegate(['more'], `v${s}-${c}`) : shell(command, `v${s}-${c}`),
      ),
    ),
  ])

const everything = (db: ToolsWorld['db']) =>
  ['runs', 'model_calls', 'score_entries', 'messages', 'score_tool_runs', 'tool_calls', 'approvals', 'score_sandboxes']
    .map((table) => rows(db, `SELECT * FROM ${table}`)) // prettier-ignore

const reached = { crashed: 0, tools: 0, sideBySide: 0, waiting: 0, stopped: 0, cutTools: 0 }

async function playOne(
  plans: Planned[][],
  person: readonly string[],
  crashAt: number | null,
  stopAt: number | null,
): Promise<number> {
  let [points, begun] = [0, false]
  let crash: { made: ReturnType<typeof copyOf>; seen: Seen[] } | undefined
  const now: { world?: ReturnType<typeof helpersWorld> } = {}
  const made = copyOf()
  made.db.sqlite.exec(ENDS)
  const goals = plans.map((_, i) => `t${i}`)
  const world = (now.world = helpersWorld(
    [step('First answer.'), step('I will share this out. ', delegate(goals), shell('ls'))],
    Object.fromEntries(goals.map((goal, i) => [goal, stepsOf(plans[i]!)])),
    {
      made,
      point() {
        if (begun && points++ === crashAt)
          crash = { made: copyOf(made.db), seen: [...now.world!.seen] }
      },
    },
  ))
  const { db } = world
  await world.over(await world.start('builder', 'first question'))
  begun = true
  const runId = await world.start('builder', 'second question')

  let stopping: ReturnType<ToolsWorld['stop']> | undefined
  const [answered, left] = [new Set<unknown>(), [...person]]
  for (let round = 0; !world.isOver(runId); round += 1) {
    if (round > 4000) throw new Error('The turn hangs')
    await tick(1)
    if (stopping) continue
    if (stopAt !== null && points > stopAt) {
      stopping = world.stop(runId)
      continue
    }
    const open = world.pending().filter((each) => !answered.has(each['id']))
    // Not always the oldest first.
    const card = open.at(round % 2 ? -1 : 0)
    if (card) {
      reached.sideBySide += open.length > 1 ? 1 : 0
      answered.add(card['id'])
      await world.gate.decide(String(card['id']), (left.shift() ?? 'once') as 'once')
      await world.gate.outbox.runOnce()
    } else if (
      round % 12 === 11 &&
      rows(db, "SELECT 1 FROM model_calls WHERE outcome = 'started'").length === 0
    )
      world.clock.step()
  }
  if (stopping) {
    reached.stopped += 1
    expect(['stopped', 'not_running']).toContain(await stopping)
  }
  const after = world.seen.length
  await tick(6)
  // R4-7c: the run ended after its helpers.
  expect(world.seen.slice(after)).toEqual([])
  checkHelpers(db, world.seen, world.wrong)
  nothingOpen(db)
  expect(rows(db, 'SELECT run_id FROM seen_ends WHERE run_id = ?', runId)).toHaveLength(1)
  reached.tools += world.starts().length
  // R4-7b, and the words of helpers stay in the one result.
  for (const { request, helper: theirs } of world.requests)
    expect(request.tools.some((tool) => tool.name === 'delegate')).toBe(!theirs)
  expect(world.requests.some(({ task }) => task === 'more')).toBe(false)

  if (crash) reached.crashed += 1
  const { made: disk, seen } = crash ?? { made: copyOf(db), seen: [...world.seen] }
  reached.cutTools += rows(disk.db, "SELECT 1 FROM score_tool_runs WHERE state = 'started'").length
  reached.waiting += rows(disk.db, "SELECT 1 FROM runs WHERE status = 'waiting_for_approval'").length // prettier-ignore
  const next = helpersWorld([step('Hi again.')], {}, { made: disk })
  await next.engine.recover()
  nothingOpen(disk.db)
  const settled = everything(disk.db)
  await next.engine.recover()
  expect(everything(disk.db)).toEqual(settled)
  for (const row of rows(disk.db, 'SELECT id, output FROM runs')) {
    expect(String(row['output'])).not.toContain(THEIRS)
    expect(chatTexts(disk.db, String(row['id'])).join('')).not.toContain(THEIRS)
  }

  const third = await next.start('builder', 'third question')
  await next.over(third)
  expect([next.status(third), next.errors]).toEqual(['completed', []])
  expect(next.starts()).toEqual([])
  checkHelpers(disk.db, [...seen, ...next.seen], next.wrong)
  const { request } = next.requests[0]!
  expect(isHelper(request)).toBe(false)
  const texts = request.messages.flatMap(({ parts }) =>
    parts.flatMap((part) => (part.kind === 'text' ? [part.text] : [])),
  )
  expect(texts.join('\n')).toContain('first question')
  expect(texts.join('\n')).toContain('First answer.')
  expect(texts.join('\n')).not.toContain(THEIRS)
  // Both calls of the turn are there when its step was stored, each with a result.
  const stored = rows(
    disk.db,
    "SELECT 1 FROM score_entries WHERE run_id = ? AND role = 'assistant' AND session_id = ? AND step IS NOT NULL",
    runId,
    String(rows(disk.db, 'SELECT session_id FROM runs WHERE id = ?', runId)[0]?.['session_id']),
  )
  if (stored.length > 0) {
    expect(texts.join('\n')).toContain('second question')
    expect(resultsOf(request)).toHaveLength(2)
  }
  const ends = rows(disk.db, 'SELECT count(*) AS n FROM seen_ends GROUP BY run_id')
  expect(ends.every(({ n }) => n === 1)).toBe(true)
  const rowsOf = new Set(rows(disk.db, 'SELECT request_id FROM score_tool_runs').map((row) => row['request_id'])) // prettier-ignore
  for (const each of seen) if (each.what === 'start') expect(rowsOf).toContain(each.id)
  expect(runRow(disk.db, runId)['ended_at']).not.toBeNull()
  await tick(2)
  await closeAll()
  return points
}

test('R3-9a, R4-7c: three helpers, with a crash at every point where something was stored or done', async () => {
  const plans: Planned[][] = [
    [{ before: null, calls: ['ls', 'rm -rf a'] }],
    [{ before: { fail: 'overloaded' }, calls: ['rm -rf b', 'boom'] }],
    [{ before: null, calls: ['wait', 'deeper'] }],
  ]
  const all = await playOne(plans, ['once', 'deny'], null, null)
  expect(all).toBeGreaterThan(40)
  for (let at = 0; at < all; at += 1) await playOne(plans, ['once', 'deny'], at, null)
  expect(reached.crashed).toBeGreaterThan(all - 8)
  expect(Math.min(reached.cutTools, reached.waiting)).toBeGreaterThan(1)
}, 60_000)

test('R3-9a, R4-7b, R4-7c: 1 to 16 helpers, random work, answers, Stops and crashes', async () => {
  for (const key of Object.keys(reached) as (keyof typeof reached)[]) reached[key] = 0
  await fc.assert(
    fc.asyncProperty(
      fc.oneof(
        fc.array(helper, { minLength: 1, maxLength: 4 }),
        fc.array(helper, { minLength: 5, maxLength: 16 }),
      ),
      fc.array(choice, { maxLength: 12 }),
      fc.option(fc.nat({ max: 150 }), { freq: 4 }),
      fc.option(fc.nat({ max: 150 }), { freq: 2 }),
      async (plans, person, crashAt, stopAt) => {
        await playOne(plans, person, crashAt, stopAt)
      },
    ),
    { numRuns: 100 },
  )
  expect(reached.tools).toBeGreaterThan(200)
  for (const some of Object.values(reached)) expect(some).toBeGreaterThan(1)
}, 60_000)
