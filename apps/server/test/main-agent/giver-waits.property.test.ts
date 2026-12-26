import fc from 'fast-check'
import { expect, test } from 'vitest'
import type { TaskActionName } from '../../src/domain/score-tasks/actions.ts'
import { getTask } from '../../src/domain/score-tasks/rows.ts'
import { stopTask } from '../../src/domain/score-tasks/stop.ts'
import { HttpError } from '../../src/errors.ts'
import { homeWorld } from './helpers.ts'

// Two tasks give work out and wait. That work ends in any order and in any way, also through blocked and review and back. Each giver
// hears of each final end once, stands quietly in Doing until then, and is never “unclear” while something is still out. What is
// final is counted here from the state of the tasks alone.

const WORDS = {
  done: 'It is built.\nTASK DONE',
  partly: 'TASK PARTLY: the tests',
  couldnt: 'TASK COULD NOT: no such file',
  question: 'TASK QUESTION: Which color?',
  nothing: 'All done!',
} as const
const ACTIONS: TaskActionName[] = ['answer', 'unblock', 'request_changes', 'complete', 'leave', 'archive', 'reopen', 'start', 'restart', 'block', 'request_review'] // prettier-ignore
const nth = fc.nat({ max: 5 })
const op = fc.oneof(
  { weight: 10, arbitrary: fc.record({ do: fc.constant('end' as const), i: nth, word: fc.constantFrom(...(Object.keys(WORDS) as (keyof typeof WORDS)[])) }) }, // prettier-ignore
  { weight: 1, arbitrary: fc.record({ do: fc.constant('break' as const), i: nth }) },
  { weight: 10, arbitrary: fc.record({ do: fc.constant('act' as const), i: nth, action: fc.constantFrom(...ACTIONS) }) }, // prettier-ignore
  { weight: 2, arbitrary: fc.record({ do: fc.constant('stop' as const), i: nth }) },
  { weight: 1, arbitrary: fc.record({ do: fc.constant('restart' as const) }) },
)
const met = { told: 0, viaBlocked: 0, viaReview: 0, archived: 0, stopped: 0, left: 0, twice: 0, quiet: 0 } // prettier-ignore

test('work that was given out ends in any order and way: its giver hears each final end once, and is never unclear before', async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.array(fc.record({ giver: fc.nat({ max: 1 }), to: fc.constantFrom('reviewer', 'designer'), check: fc.boolean() }), { minLength: 1, maxLength: 5 }), // prettier-ignore
      fc.array(op, { minLength: 10, maxLength: 40, size: 'max' }),
      async (gifts, ops) => {
        const w = homeWorld()
        w.engine('score')
        const view = (id: string) => getTask(w.db.sqlite, id, w.tick())!
        const at = <T>(list: readonly T[], i: number): T | undefined => list[i % Math.max(1, list.length)] // prettier-ignore
        const jobOf = (turnId: string) => String(w.db.sqlite.prepare('SELECT job_id FROM message_runs WHERE turn_id = ?').get(turnId)!['job_id']) // prettier-ignore
        const over = (id: string) => {
          const { status, wanted } = w.task(id)
          return ['done', 'archived'].includes(status) || (status === 'todo' && !wanted)
        }
        const givers = ['lead', 'builder'].map((agentId) => ({ agentId, id: w.create({ assignee: agentId }).id })) // prettier-ignore
        const unclear = new Set<string>()
        const children: { id: string; giver: string; ends: number; line: number; was: Set<string> }[] = [] // prettier-ignore
        const linesOf = (id: string) => Number(w.db.sqlite.prepare("SELECT max(n) AS n FROM score_task_activity WHERE task_id = ? AND kind NOT IN ('comment', 'assigned')").get(id)!['n']) // prettier-ignore
        /** How often the giver was told that this one is over; a question to the giver itself is something else. */
        const toldOf = (giver: string, n: number) =>
          w.db.sqlite
            .prepare(
              "SELECT input FROM message_runs WHERE job_id = ? AND input LIKE 'This is what came of%'",
            ) // prettier-ignore
            .all(w.task(giver).job_id)
            .flatMap(({ input }) => [...String(input).matchAll(/^T-(\d+) \([^)]*\): (.*)$/gm)])
            .filter(([, key, fact]) => Number(key) === n && !fact!.startsWith('question.')).length
        const check = () => {
          for (const one of children) {
            const giver = w.task(one.giver)
            if (giver.status !== 'running') continue
            const { status, n } = w.task(one.id)
            one.was.add(status)
            const line = linesOf(one.id)
            if (over(one.id) && line > one.line) {
              one.ends += 1
              met.told += 1
              if (one.was.has('blocked')) met.viaBlocked += 1
              if (one.was.has('review')) met.viaReview += 1
              if (status === 'archived') met.archived += 1
              if (one.ends > 1) met.twice += 1
              one.was.clear()
            }
            one.line = line
            expect(toldOf(one.giver, n), `T-${n} is ${status}`).toBe(one.ends)
          }
          for (const { id } of givers) {
            const out = children.filter((one) => one.giver === id && !over(one.id))
            const task = view(id)
            // Work that the person takes up again after the giver had ended is no longer its own.
            const now = task.need?.kind === 'unclear'
            if (now && !unclear.has(id)) expect(out, 'unclear while something is out').toEqual([])
            if (now) unclear.add(id)
            const asks = out.filter((one) => view(one.id).need)
            if (!task.gaveOut || !asks.length) continue
            met.quiet += 1
            expect(task).toMatchObject({ column: 'working', need: null })
            for (const one of asks) {
              const { key } = view(one.id)
              expect(task.gaveOut.find((work) => work.key === key)).toMatchObject({ asks: true })
            }
          }
        }
        const pass = async () => {
          await w.wake()
          check()
          w.dispatch()
          // A giver that was told ends its turn, and says how its task ended only when nothing is out.
          for (const turn of w.active())
            if (givers.some(({ id }) => w.task(id).job_id === jobOf(turn.turnId)))
              w.end(turn, 'completed', 'I wait.')
          await w.wake()
          check()
          w.dispatch()
        }
        try {
          await w.wake()
          w.dispatch()
          for (const { giver, to, check: looks } of gifts) {
            const { agentId, id } = givers[giver]!
            const turn = w.active().find((one) => one.agentId === agentId)!
            const made = await (agentId === 'lead'
              ? w.give(turn, { title: 'Look', agentId: to })
              : w.make(turn, { title: 'Look', assignee: to }))
            if (typeof made === 'string') throw new Error(made)
            if (looks) w.patch(made.id, { check: true })
            children.push({ id: made.id, giver: id, ends: 0, line: 0, was: new Set() })
          }
          await pass()
          for (const one of ops) {
            const child = 'i' in one ? at(children, one.i) : undefined
            if (one.do === 'end' || one.do === 'break') {
              const turn = at(w.active(), one.i)
              if (turn) w.end(turn, one.do === 'end' ? 'completed' : 'failed', one.do === 'end' ? WORDS[one.word] : 'It broke.') // prettier-ignore
            } else if (one.do === 'restart') await w.restart()
            else if (child) {
              try {
                if (one.do === 'act') {
                  w.act(child.id, one.action, 'Blue')
                  if (one.action === 'leave') met.left += 1
                } else {
                  const { running } = w.db.tx((tx) => stopTask(tx, child.id, w.tick()))
                  met.stopped += 1
                  for (const { runId } of running)
                    w.end(w.active().find((turn) => turn.runId === runId)!, 'cancelled', 'stopped') // prettier-ignore
                }
              } catch (error) {
                if (!(error instanceof HttpError)) throw error
              }
            }
            await pass()
          }
          // The person puts everything away: then nobody waits any more.
          for (let i = 0; i < 40 && children.some(({ id }) => !over(id)); i += 1) {
            for (const turn of w.active()) w.end(turn, 'completed', WORDS.done)
            await pass()
            for (const { id } of children)
              if (['blocked', 'review'].includes(w.status(id))) w.act(id, 'archive')
            await pass()
          }
          for (const { id } of givers) expect(view(id).badge?.kind).not.toBe('waits_for_work')
          expect(w.errors).toEqual([])
        } finally {
          await w.close()
        }
      },
    ),
    { numRuns: 100 },
  )
  expect(Math.min(...Object.values(met)), JSON.stringify(met)).toBeGreaterThan(5)
}, 240_000)
