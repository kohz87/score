import fc from 'fast-check'
import { expect, test } from 'vitest'
import { noteStrangers } from '../../src/domain/connector-sign-in/strangers.ts'
import type { ActionRule } from '@score/contract'
import { chooseMain } from '../../src/domain/main-agent/main.ts'
import { PASSED_PER_MESSAGE, passedIn } from '../../src/domain/main-agent/passed.ts'
import { setRule } from '../../src/domain/main-agent/rules.ts'
import { unwantTask } from '../../src/domain/score-tasks/store.ts'
import { HttpError } from '../../src/errors.ts'
import type { Running } from '../domain/exchange-harness.ts'
import { TEAM } from '../score/tasks-at-work-helpers.ts'
import { homeWorld } from './helpers.ts'

// RT.U5-1: who can give work out, how much, and what of it starts by itself, in any order of the person's messages, the web, mail,
// results, restarts, Start and the person's rule for giving work out. The test keeps its own account of which chats words from outside have reached.

const nth = fc.nat({ max: 7 })
const of = <T extends string>(name: T) => fc.constant(name)
const op = fc.oneof(
  { weight: 6, arbitrary: fc.record({ do: of('ask'), whom: fc.constantFrom('lead', 'lead', 'lead', 'builder') }) }, // prettier-ignore
  { weight: 2, arbitrary: fc.record({ do: of('team') }) },
  {
    weight: 12,
    arbitrary: fc.record({
      do: of('give'),
      home: fc.integer({ min: 0, max: 4 }).map((n) => n > 0),
      i: nth,
      to: fc.constantFrom(...TEAM),
      room: fc.constantFrom(undefined, undefined, 'team', 'other'),
      times: fc.constantFrom(1, 1, 2, 12),
    }),
  },
  { weight: 4, arbitrary: fc.record({ do: of('make'), to: fc.constantFrom(...TEAM) }) },
  { weight: 2, arbitrary: fc.record({ do: of('web'), i: nth }) },
  { weight: 2, arbitrary: fc.record({ do: of('mail'), i: nth }) },
  { weight: 12, arbitrary: fc.record({ do: of('end'), i: nth, good: fc.boolean() }) },
  { weight: 8, arbitrary: fc.record({ do: of('start'), i: nth, twice: fc.boolean() }) },
  { weight: 1, arbitrary: fc.record({ do: of('skip'), i: nth }) },
  { weight: 2, arbitrary: fc.record({ do: of('act'), i: nth, action: fc.constantFrom('request_changes', 'reopen', 'restart', 'archive', 'schedule', 'unblock') }) }, // prettier-ignore
  { weight: 1, arbitrary: fc.record({ do: of('main'), on: fc.boolean() }) },
  { weight: 2, arbitrary: fc.record({ do: of('rule'), rule: fc.constantFrom<ActionRule[]>('do', 'do', 'ask', 'never') }) }, // prettier-ignore
  { weight: 3, arbitrary: fc.record({ do: of('crash'), left: fc.integer({ min: 1, max: 4 }), stored: fc.boolean() }) }, // prettier-ignore
)
const met = {
  free: 0,
  held: 0,
  started: 0,
  byResult: 0,
  inTelling: 0,
  refused: 0,
  limited: 0,
  byRule: 0,
  never: 0,
  made: 0,
  madeHeld: 0,
}

test('after words from outside only the person starts what is given out; before them it starts by itself', async () => {
  await fc.assert(
    fc.asyncProperty(fc.array(op, { minLength: 20, maxLength: 70, size: 'max' }), async (ops) => {
      const w = homeWorld()
      w.engine('score')
      const { sqlite } = w.db
      /** The chats that words from outside have reached. */
      const outside = new Set<string>()
      const given = new Map<string, { held: boolean; chain: string }>()
      /** What the person started, or took into their own hands otherwise. */
      const started = new Set<string>()
      const touched = new Set<string>()
      let isMain = true
      let rule: ActionRule = 'do'
      let steps = 0
      let seenTold = 0
      const at = <T>(list: T[], i: number): T | undefined => list[i % Math.max(1, list.length)]
      const turnRow = (turn: Running) =>
        sqlite
          .prepare(
            'SELECT job_id AS job, chain_id AS chain, input FROM message_runs WHERE run_id = ?',
          ) // prettier-ignore
          .get(turn.runId) as { job: string; chain: string; input: string }
      const allowed = (work: () => unknown) => {
        try {
          work()
          return true
        } catch (error) {
          if (!(error instanceof HttpError)) throw error
          return false
        }
      }
      const begun = () => new Map(w.begun().map(({ id, n }) => [id, n]))
      const check = () => {
        const works = begun()
        for (const [id, { held }] of given)
          if (held && !started.has(id)) expect(works.get(id) ?? 0, 'it started by itself').toBe(0)
        const perChain = new Map<string, number>()
        for (const { chain } of given.values()) perChain.set(chain, (perChain.get(chain) ?? 0) + 1)
        for (const n of perChain.values()) expect(n).toBeLessThanOrEqual(PASSED_PER_MESSAGE)
        expect(w.tasks().map(({ id }) => id).sort()).toEqual([...given.keys()].sort()) // prettier-ignore
      }
      /** A result that was told brings what its chat has read to Home. */
      const hear = () => {
        for (const { input } of w.told().slice(seenTold))
          for (const [, n] of input.matchAll(/^T-(\d+) \(/gm)) {
            const task = w.tasks().find((one) => one.n === Number(n))!
            if (task.job_id === null || !outside.has(task.job_id)) continue
            if (!outside.has(w.home.jobId)) met.byResult += 1
            outside.add(w.home.jobId)
          }
        seenTold = w.told().length
      }
      const giveOut = async (
        turn: Running,
        args: { title: string; agentId: string; roomId?: string },
      ) => {
        // prettier-ignore
        const { job, chain, input } = turnRow(turn)
        const may = isMain && turn.agentId === 'lead' && job === w.home.jobId
        const made = await w.give(turn, args)
        if (typeof made === 'string') {
          if (may && rule === 'never') {
            expect(made).toBe('rule_never')
            met.never += 1
            return
          }
          if (may) expect(made).toBe('rate_limited')
          else expect(made).toBe('not_main')
          met[may ? 'limited' : 'refused'] += 1
          return
        }
        expect(may, 'only the main agent, only on Home').toBe(true)
        expect(rule).not.toBe('never')
        const held = outside.has(job) || rule === 'ask'
        expect(made).toMatchObject({ startsByItself: !held })
        // Words from outside are the reason that counts, whatever the rule says.
        const byRule = held && !outside.has(job)
        const shown = passedIn(sqlite, job).find(({ taskId }) => taskId === made.id)
        if (shown) expect(shown).toMatchObject({ held, byRule })
        if (byRule) met.byRule += 1
        given.set(made.id, { held, chain })
        met[held ? 'held' : 'free'] += 1
        if (held && input.startsWith('This is what came of')) met.inTelling += 1
      }
      try {
        for (const one of ops) {
          w.dispatch()
          const turn = 'i' in one ? at(w.active(), one.i) : undefined
          if (one.do === 'ask') w.talk(one.whom, 'Do it')
          else if (one.do === 'team') w.h.ask('lead', 'In the team')
          else if (one.do === 'give') {
            const giver = one.home ? w.leads() : turn
            for (let n = 0; giver && n < one.times; n += 1)
                await giveOut(giver, { title: 'Look', agentId: one.to, ...(one.room ? { roomId: one.room } : {}) }) // prettier-ignore
          } else if (one.do === 'make') {
            const maker = w.active().find((one) => one.agentId === 'lead' && turnRow(one).job !== w.home.jobId) // prettier-ignore
            if (maker) {
              const { job } = turnRow(maker)
              // For this moment the chat's ordinary talk is a job that it leads.
              const leads = (yes: boolean) =>
                sqlite.prepare("UPDATE jobs SET is_default = ?, state = 'open' WHERE id = ?").run(yes ? 0 : 1, job) // prettier-ignore
              leads(true)
              const made = await w.make(maker, { title: 'Look', assignee: one.to })
              leads(false)
              if (made === 'rate_limited') expect(given.size).toBeGreaterThanOrEqual(20)
              else if (typeof made === 'string')
                expect([made, isMain, rule]).toEqual(['rule_never', true, 'never'])
              else {
                const held = isMain && (rule === 'ask' || outside.has(job))
                expect(made.startsByItself).toBe(!held)
                // Nobody counts these against a message of the person.
                given.set(made.id, { held, chain: made.id })
                met[held ? 'madeHeld' : 'made'] += 1
              }
            }
          } else if (one.do === 'web' && turn) {
            // As the engine stores a step: before the tool runs.
            sqlite
              .prepare(
                "INSERT INTO tool_calls (run_id, seq, tool, status, started_at) VALUES (?, ?, 'web_fetch', 'running', ?)",
              ) // prettier-ignore
              .run(turn.runId, (steps += 1), w.tick())
            outside.add(turnRow(turn).job)
          } else if (one.do === 'mail' && turn) {
            const { job } = turnRow(turn)
            w.db.tx((tx) => noteStrangers(tx, { jobId: job }))
            outside.add(job)
          } else if (one.do === 'end' && turn) w.end(turn, one.good ? 'completed' : 'failed')
          else if (one.do === 'start') {
            const waits = w.tasks().filter(({ id, status }) => given.get(id)?.held && status === 'todo') // prettier-ignore
            const task = at(waits, one.i)
            if (task && allowed(() => w.act(task.id, 'start', undefined, 'needs_you'))) {
              started.add(task.id)
              met.started += 1
              if (one.twice) w.act(task.id, 'start', undefined, 'planned')
            }
          } else if (one.do === 'skip') {
            const task = at(w.tasks(), one.i)
            if (task) {
              w.db.tx((tx) => unwantTask(tx, task.id, w.tick()))
              touched.add(task.id)
            }
          } else if (one.do === 'act') {
            const task = at(w.tasks(), one.i)
            if (task && allowed(() => w.act(task.id, one.action as 'start'))) {
              touched.add(task.id)
              if (['request_changes', 'restart'].includes(one.action)) started.add(task.id)
              // Out of a block it is a start; out of a pause it isn't.
              if (one.action === 'unblock' && task.status === 'blocked') started.add(task.id)
            }
          } else if (one.do === 'main') {
            isMain = one.on
            w.db.tx((tx) => chooseMain(tx, one.on ? 'lead' : null, w.tick()))
          } else if (one.do === 'rule') {
            // It holds for this agent, also while another one or nobody is the main agent.
            if (isMain) {
              rule = one.rule
              w.db.tx((tx) => setRule(tx, { agentId: 'lead', kind: 'give', rule, verified: false }, w.tick())) // prettier-ignore
            }
          } else if (one.do === 'crash') await w.crash(one.left, one.stored)
          await w.wake()
          hear()
          check()
        }
        for (let round = 0; round < 400; round += 1) {
          await w.wake()
          hear()
          check()
          const turns = [...w.dispatch(), ...w.active()]
          if (turns[0]) w.end(turns[0])
          else if (!w.waiting().length && !w.running().length) break
        }
        expect(w.errors).toEqual([])
        const works = begun()
        for (const [id, { held }] of given) {
          if (touched.has(id)) continue
          const should = !held || started.has(id)
          expect(works.get(id) ?? 0, `${id} ${held ? 'held' : 'free'}`).toBe(should ? 1 : 0)
          if (!should) expect(w.status(id)).toBe('todo')
        }
      } finally {
        await w.close()
      }
    }),
    { numRuns: 120 },
  )
  expect(Math.min(...Object.values(met)), JSON.stringify(met)).toBeGreaterThan(5)
}, 180_000)
