import fc from 'fast-check'
import { expect, test } from 'vitest'
import { PASSED_PER_MESSAGE } from '../../src/domain/main-agent/passed.ts'
import { HttpError } from '../../src/errors.ts'
import { TEAM } from '../score/tasks-at-work-helpers.ts'
import { homeWorld } from './helpers.ts'

// RT.U5-1: what the main agent gave out comes back into its chat, once, in any order of person, agent, crash and restart, and
// not at all when nobody asks for it any more.

const nth = fc.nat({ max: 7 })
const op = fc.oneof(
  { weight: 5, arbitrary: fc.record({ do: fc.constant('ask' as const) }) },
  {
    weight: 9,
    arbitrary: fc.record({
      do: fc.constant('give' as const),
      to: fc.constantFrom(...TEAM),
      room: fc.constantFrom(undefined, undefined, 'team', 'other'),
      times: fc.constantFrom(1, 1, 2, 12),
    }),
  },
  {
    weight: 14,
    arbitrary: fc.record({
      do: fc.constant('turn' as const),
      i: nth,
      how: fc.constantFrom('reply', 'finish', 'finish', 'block', 'failed'),
    }),
  },
  {
    weight: 4,
    arbitrary: fc.record({
      do: fc.constant('act' as const),
      i: nth,
      action: fc.constantFrom('request_changes', 'complete', 'unblock', 'block', 'archive'),
    }),
  },
  { weight: 1, arbitrary: fc.record({ do: fc.constant('stop' as const), i: nth }) },
  { weight: 1, arbitrary: fc.record({ do: fc.constant('delete' as const), i: nth }) },
  { weight: 2, arbitrary: fc.record({ do: fc.constant('busy' as const), on: fc.boolean() }) },
  {
    weight: 4,
    arbitrary: fc.record({
      do: fc.constant('crash' as const),
      left: fc.integer({ min: 1, max: 4 }),
      stored: fc.boolean(),
    }),
  },
)
const met = { told: 0, together: 0, limited: 0, deleted: 0, crashed: 0, again: 0, notReady: 0 }

test('what was given out comes back once, whatever happens in between', async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.constantFrom('hermes' as const, 'score' as const),
      fc.array(op, { minLength: 15, maxLength: 60, size: 'max' }),
      async (runtime, ops) => {
        const w = homeWorld()
        w.engine(runtime)
        const { sqlite } = w.db
        const gone = new Set<string>()
        const asked: string[] = []
        let words = 0
        const refusable = (work: () => unknown) => {
          try {
            work()
            return true
          } catch (error) {
            if (!(error instanceof HttpError)) throw error
            return false
          }
        }
        const at = <T>(list: T[], i: number): T | undefined => list[i % Math.max(1, list.length)]
        const passed = () =>
          sqlite
            .prepare('SELECT task_id AS id, chain_id AS chain, told FROM passed_tasks')
            .all() as {
            id: string
            chain: string
            told: number
          }[]
        /** The newest ending of a task that rests. */
        const ending = (id: string) =>
          sqlite
            .prepare(
              `SELECT author, text FROM score_task_activity WHERE task_id = ? AND kind IN ('finish', 'fail', 'block') ORDER BY n DESC LIMIT 1`,
            )
            .get(id) as { author: string; text: string } | undefined
        const ready = (on: boolean) =>
          sqlite
            .prepare("UPDATE agent_lifecycle SET state = ? WHERE agent_id = 'lead'")
            .run(on ? 'ready' : 'needs_attention')
        const finish = (turn: ReturnType<typeof w.active>[number], how: string) => {
          const word = `Word-${(words += 1)}-.`
          if (how === 'finish' || how === 'block')
            refusable(() => w.say(turn, how as 'finish', word))
          w.end(turn, how === 'failed' ? 'failed' : 'completed', word)
        }
        const check = () => {
          const told = w.told()
          for (let k = 1; k <= words; k += 1) {
            const n = told.filter(({ input }) => input.includes(`Word-${k}-.`)).length
            expect(n, `Word-${k}- was told ${n} times`).toBeLessThanOrEqual(1)
          }
          for (const one of told) {
            expect(one.job_id).toBe(w.home.jobId)
            expect(one.hop).toBeGreaterThan(0)
          }
          for (const chain of asked)
            expect(passed().filter((one) => one.chain === chain).length).toBeLessThanOrEqual(
              PASSED_PER_MESSAGE,
            )
        }
        try {
          for (const one of ops) {
            w.dispatch()
            if (one.do === 'ask')
              // Refused while it isn't ready.
              refusable(() => asked.push(w.talk('lead', `Ask ${asked.length + 1}`)))
            else if (one.do === 'give') {
              const turn = w.leads()
              for (let n = 0; turn && n < one.times; n += 1) {
                const made = await w.give(turn, {
                  ...{ title: `Look ${words}`, agentId: one.to },
                  ...(one.room ? { roomId: one.room } : {}),
                })
                if (made === 'rate_limited') met.limited += 1
              }
            } else if (one.do === 'turn') {
              const turn = at(w.active(), one.i)
              if (turn) finish(turn, one.how)
            } else if (one.do === 'act') {
              const task = at(w.tasks(), one.i)
              if (task && refusable(() => w.act(task.id, one.action as 'start')))
                if (one.action === 'request_changes') met.again += 1
            } else if (one.do === 'stop') {
              const task = at(w.running(), one.i)
              if (task) w.stop(task)
            } else if (one.do === 'delete') {
              const chain = at(asked, one.i)
              if (chain && !gone.has(chain) && refusable(() => w.remove(chain))) {
                gone.add(chain)
                met.deleted += 1
              }
            } else if (one.do === 'busy') {
              ready(!one.on)
              if (one.on) met.notReady += 1
            } else {
              met.crashed += 1
              await w.crash(one.left, one.stored)
              check()
            }
            const before = w.told().length
            const dead = new Set(gone)
            await w.wake()
            check()
            for (const { chain_id } of w.told().slice(before))
              expect(dead.has(chain_id)).toBe(false)
          }
          ready(true)
          for (let round = 0; round < 300; round += 1) {
            await w.wake()
            check()
            const turns = [...w.dispatch(), ...w.active()]
            if (turns[0]) finish(turns[0], 'reply')
            else if (w.running()[0]) w.stop(w.running()[0]!)
            else if (!w.waiting().length) break
          }
          expect(w.errors).toEqual([])
          const told = w.told()
          met.together += told.filter(({ input }) => (input.match(/^T-\d+ \(/gm) ?? []).length > 1).length // prettier-ignore
          for (const { id, chain } of passed()) {
            const last = ending(id)
            if (!last || !['review', 'blocked', 'done'].includes(w.status(id))) continue
            const n = told.filter(({ input }) => input.includes(last.text)).length
            // What the person did themselves is no news to them.
            if (last.author === 'you' || !/Word-/.test(last.text)) continue
            if (!gone.has(chain)) {
              expect(n, `${id}: ${last.text}`).toBe(1)
              met.told += 1
            }
          }
          await w.wake()
          expect(w.told()).toHaveLength(told.length)
        } finally {
          await w.close()
        }
      },
    ),
    { numRuns: 120 },
  )
  expect(Math.min(...Object.values(met)), JSON.stringify(met)).toBeGreaterThan(5)
}, 180_000)
