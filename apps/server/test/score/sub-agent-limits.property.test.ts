import fc from 'fast-check'
import { expect, test } from 'vitest'
import { changeJobSubagents, setCeiling } from '../../src/domain/subagents.ts'
import type { FakeStep } from '../../src/runtimes/score/fake-provider.ts'
import { closeAll, copyOf, engineSuite, rows, runRow, USAGE } from './engine-helpers.ts'
import { tick } from './gate-helpers.ts'
import { delegate, helpersWorld } from './sub-agents-helpers.ts'
import { nothingOpen, shell, step, type ToolsWorld } from './tools-loop-helpers.ts'

// R4-8a, c and d on the real loop, gate and engine: random limits that change while helpers work, answers, Stops and crashes.

engineSuite()

/** Written by the database itself at the moment a helper starts: how many work then, and how many may. */
const STARTS = `
  CREATE TABLE seen_starts (working INTEGER, most INTEGER);
  CREATE TRIGGER seen_start AFTER INSERT ON subagents BEGIN
    INSERT INTO seen_starts
    SELECT (SELECT count(*) FROM subagents WHERE job_id = NEW.job_id AND profile = NEW.profile AND state = 'running'),
      MIN(COALESCE((SELECT max_concurrent FROM subagent_agents WHERE profile = NEW.profile), 4),
          COALESCE((SELECT subagents_max_concurrent FROM jobs WHERE id = NEW.job_id), 99));
  END;`
const JOB = "(SELECT id FROM jobs WHERE room_id = 'direct-builder' AND is_default = 1)"

const work = fc.constantFrom('ls', 'wait', 'boom', 'rm -rf a', 'unpriced', 'refused')
const scriptOf = (kind: string): FakeStep[] => {
  if (kind === 'refused') return [{ fail: 'auth' }]
  if (kind !== 'unpriced') return step('Working. ', shell(kind))
  return [
    { event: { kind: 'text', text: 'No usage.' } },
    { event: { kind: 'finish', reason: 'stop', calls: [], usage: null, state: null } },
  ]
}
const limits = fc.record({
  agent: fc.integer({ min: 1, max: 5 }),
  job: fc.option(fc.integer({ min: 1, max: 5 })),
  total: fc.option(fc.integer({ min: 1, max: 8 }), { freq: 3 }),
})

test('R4-8a, R4-8c, R4-8d: never more at once than may be, each counted once, no card left running, and the cost once', async () => {
  const reached = { full: 0, refused: 0, stopped: 0, cut: 0, unknown: 0, changed: 0 }
  await fc.assert(
    fc.asyncProperty(
      fc.array(fc.array(work, { maxLength: 2 }), { minLength: 1, maxLength: 9 }),
      limits,
      fc.array(fc.record({ at: fc.nat({ max: 60 }), limits }), { maxLength: 3 }),
      fc.option(fc.nat({ max: 20 }), { freq: 3 }),
      fc.option(fc.nat({ max: 120 }), { freq: 3 }),
      async (plans, first, changes, stopAt, crashAt) => {
        const made = copyOf()
        const { db } = made
        const goals = plans.map((_, i) => `t${i}`)
        let points = 0
        let crash: ReturnType<typeof copyOf> | undefined
        const world = helpersWorld(
          [step('', delegate(goals))],
          Object.fromEntries(goals.map((goal, i) => [goal, plans[i]!.map(scriptOf)])),
          { made, point: () => void (points++ === crashAt && (crash = copyOf(db))) },
        )
        db.sqlite.exec(STARTS)
        const set = ({ agent, job, total }: typeof first) =>
          db.tx((sqlite) => {
            setCeiling(sqlite, 'builder', { maxConcurrent: agent })
            const jobId = String(sqlite.prepare(`SELECT ${JOB} AS id`).get()!['id'])
            changeJobSubagents(sqlite, jobId, { maxConcurrent: job, maxTotal: total })
          })
        set(first)
        const runId = await world.start()
        let stopping: ReturnType<ToolsWorld['stop']> | undefined
        for (let round = 0; !world.isOver(runId); round += 1) {
          if (round > 4000) throw new Error('The turn hangs')
          for (const each of changes.filter(({ at }) => at === round)) {
            set(each.limits)
            reached.changed += 1
          }
          if (stopAt === round) stopping = world.stop(runId)
          if (!stopping && world.pending().length > 0) await world.answer(runId, 'once')
          await tick(1)
        }
        await stopping
        await tick(4)
        if (stopping) reached.stopped += 1

        const starts = rows(db, 'SELECT working, most FROM seen_starts')
        for (const { working, most } of starts)
          expect(Number(working)).toBeLessThanOrEqual(Number(most))
        if (starts.some(({ working, most }) => working === most)) reached.full += 1
        if (starts.length < goals.length) reached.refused += 1

        const check = (each: typeof db) => {
          nothingOpen(each)
          expect(rows(each, "SELECT 1 FROM subagents WHERE state = 'running'")).toEqual([])
          const [count] = rows(each, `SELECT subagents_used AS n FROM jobs WHERE id = ${JOB}`)
          expect(rows(each, 'SELECT 1 FROM subagents')).toHaveLength(Number(count!['n']))
        }
        check(db)
        expect([world.errors, world.wrong]).toEqual([[], []])

        // Each call belongs to the turn or to one helper, and the run costs what they cost together.
        const paid = rows(
          db,
          `SELECT e.session_id AS lane, c.cost_usd AS usd, c.outcome FROM model_calls c
           LEFT JOIN score_entries e ON e.run_id = c.run_id AND e.step = c.n AND e.role = 'assistant'
           WHERE c.run_id = ? AND c.outcome != 'rejected'`,
          runId,
        )
        const known = paid.every(({ usd }) => usd !== null)
        const sum = paid.reduce((all, { usd }) => all + Number(usd), 0)
        expect(runRow(db, runId)['cost_usd']).toBe(known ? sum : null)
        const cards = rows(db, 'SELECT id, cost_usd AS usd, tokens FROM subagents')
        if (known) {
          const own = paid.filter(({ lane }) => !cards.some(({ id }) => id === lane))
          const theirs = cards.reduce((all, { usd }) => all + Number(usd), 0)
          expect(theirs + own.reduce((all, { usd }) => all + Number(usd), 0)).toBe(sum)
        } else reached.unknown += 1
        for (const { id, usd, tokens } of cards) {
          const its = paid.filter(({ lane }) => lane === id)
          if (its.some((call) => call['usd'] === null)) expect([usd, tokens]).toEqual([null, null])
          else if (usd !== null)
            expect(tokens).toBe((Number(usd) / 0.25) * (USAGE.input + USAGE.output))
        }

        if (crash) {
          reached.cut += rows(crash.db, "SELECT 1 FROM subagents WHERE state = 'running'").length
          const next = helpersWorld([], {}, { made: crash })
          await next.engine.recover()
          check(crash.db)
        }
        await closeAll()
      },
    ),
    { numRuns: 80 },
  )
  for (const [what, some] of Object.entries(reached)) expect(some, what).toBeGreaterThan(3)
}, 60_000)
