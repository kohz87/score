import fc from 'fast-check'
import { expect, test } from 'vitest'
import { CallTurns } from '../../src/runtimes/score/sub-agents/call-turns.ts'
import { closeAll, copyOf, engineSuite, rows } from './engine-helpers.ts'
import { tick } from './gate-helpers.ts'
import { delegate, helpersWorld } from './sub-agents-helpers.ts'
import { nothingOpen, shell, step } from './tools-loop-helpers.ts'

// Helpers beside each other under a spending limit (RT-runtime.md 6.3).

engineSuite()

/** Written by the database itself when a call starts: how many run then, and what was spent before it. */
const CALLS = `
  CREATE TABLE seen_calls (at_once INTEGER, spent REAL);
  CREATE TRIGGER seen_call AFTER INSERT ON model_calls BEGIN
    INSERT INTO seen_calls SELECT TOTAL(outcome = 'started'), TOTAL(cost_usd) FROM model_calls WHERE run_id = NEW.run_id;
  END;`
/** What a call costs in these worlds. */
const PRICE = 0.25

test('SP-b: under a limit one helper calls at a time and together they pass it by one call at most; without one nobody waits', async () => {
  const reached = { sideBySide: 0, over: 0, under: 0, stopped: 0, changed: 0 }
  await fc.assert(
    fc.asyncProperty(
      fc.array(fc.array(fc.constantFrom('ls', 'wait', 'boom', 'rm -rf a'), { maxLength: 3 }), { minLength: 2, maxLength: 8 }), // prettier-ignore
      fc.option(fc.integer({ min: 1, max: 64 }).map((n) => n / 8), { freq: 4 }), // prettier-ignore
      fc.option(fc.nat({ max: 60 }), { freq: 3 }),
      fc.array(fc.record({ at: fc.nat({ max: 60 }), cap: fc.constantFrom(null, 0.5, 3) }), { maxLength: 1 }), // prettier-ignore
      async (plans, cap, stopAt, changes) => {
        const goals = plans.map((_, i) => `t${i}`)
        const world = helpersWorld(
          [step('', delegate(goals))],
          Object.fromEntries(
            goals.map((goal, i) => [goal, plans[i]!.map((command) => step('', shell(command)))]),
          ),
        )
        const { db } = world
        db.sqlite.exec(CALLS)
        const limit = (most: number | null) =>
          db.sqlite.prepare('UPDATE jobs SET spend_cap_usd = ?').run(most)
        limit(cap)
        const runId = await world.start()
        let stopping: Promise<unknown> | undefined
        for (let round = 0; !world.isOver(runId); round += 1) {
          if (round > 4000) throw new Error('Somebody waits for ever')
          for (const each of changes.filter(({ at }) => at === round)) {
            limit(each.cap)
            reached.changed += 1
          }
          if (round === stopAt) stopping = world.stop(runId)
          if (!stopping && world.pending().length > 0) await world.answer(runId, 'once')
          await tick(1)
        }
        await stopping
        if (stopping) reached.stopped += 1
        nothingOpen(db)
        expect(world.wrong).toEqual([])

        const calls = rows(db, 'SELECT at_once, spent FROM seen_calls')
        const most = Math.max(...calls.map((each) => Number(each['at_once'])))
        // A limit that came while calls ran holds from the next call on: only that nobody waits for ever is asked then.
        if (changes.length === 0 && cap !== null) {
          expect(most).toBe(1)
          for (const { spent } of calls) expect(Number(spent)).toBeLessThan(cap)
          const [all] = rows(db, 'SELECT TOTAL(cost_usd) AS usd FROM model_calls')
          expect(Number(all!['usd'])).toBeLessThan(cap + PRICE)
          reached[Number(all!['usd']) >= cap ? 'over' : 'under'] += 1
        }
        if (changes.length === 0 && cap === null && most > 1) reached.sideBySide += 1
        await closeAll()
      },
    ),
    { numRuns: 100 },
  )
  for (const [what, some] of Object.entries(reached)) expect(some, what).toBeGreaterThan(3)
}, 60_000)

test('eight helpers and one cent left: one of them calls, and the others end with the limit', async () => {
  const made = copyOf()
  const goals = Array.from({ length: 8 }, (_, i) => `t${i}`)
  const world = helpersWorld([step('', delegate(goals))], {}, { made })
  made.db.sqlite.prepare('UPDATE jobs SET spend_cap_usd = ?').run(PRICE + 0.01)
  await world.over(await world.start())
  expect(world.helperRequests()).toHaveLength(1)
})

test('SP-c: whoever waits for a call gets it, whatever limits come and go and whoever is stopped; one job doesn’t hold another', async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.array(
        fc.record({
          job: fc.constantFrom('a', 'b'),
          calls: fc.integer({ min: 1, max: 4 }),
          stops: fc.option(fc.nat({ max: 20 }), { freq: 3 }),
        }),
        { minLength: 1, maxLength: 8 },
      ),
      fc.array(fc.boolean(), { minLength: 1, maxLength: 12 }),
      async (helpers, limits) => {
        const turns = new CallTurns()
        let round = 0
        const limited = () => limits[Math.floor(round / 3) % limits.length]!
        const always = limits.every(Boolean)
        const busy: Record<string, number> = { a: 0, b: 0 }
        const work = async (
          { job, calls }: (typeof helpers)[number],
          i: number,
          stop: AbortSignal,
        ) => {
          for (let n = 0; n < calls && !stop.aborted; n += 1) {
            await turns.enter(job, `h${i}`, limited, stop)
            // It looked, and looks again without a call.
            if (n % 2) await turns.enter(job, `h${i}`, limited, stop)
            if (stop.aborted) break
            busy[job]! += 1
            if (always) expect(busy[job]).toBe(1)
            await tick(2)
            busy[job]! -= 1
            turns.leave(job, `h${i}`)
          }
          turns.leave(job, `h${i}`)
        }
        const stops = helpers.map(() => new AbortController())
        let done = false
        const all = Promise.all(helpers.map((each, i) => work(each, i, stops[i]!.signal)))
        void all.then(() => (done = true), () => (done = true)) // prettier-ignore
        for (; !done; round += 1) {
          if (round > 1000) throw new Error('Somebody waits for ever')
          helpers.forEach(({ stops: when }, i) => when === round && stops[i]!.abort())
          await tick(1)
        }
        await all
      },
    ),
    { numRuns: 100 },
  )
}, 60_000)
