import { NEED_BUTTONS, type TaskButton, type TaskSummary } from '@score/contract'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { noteStrangers } from '../../src/domain/connector-sign-in/strangers.ts'
import { GIVEN_TOOLS } from '../../src/domain/main-agent/given-tools.ts'
import type { TaskActionName } from '../../src/domain/score-tasks/actions.ts'
import { getTask } from '../../src/domain/score-tasks/rows.ts'
import { stopTask } from '../../src/domain/score-tasks/stop.ts'
import { HttpError } from '../../src/errors.ts'
import type { Caller, HandlerDeps } from '../../src/mcp/handlers/types.ts'
import type { Running } from '../domain/exchange-harness.ts'
import { TEAM } from '../score/tasks-at-work-helpers.ts'
import { homeWorld, type HomeWorld } from './helpers.ts'

// The rules of decisions 229 and 230 together: times, tasks that wait for others, work given out, its results and questions, Stop,
// pauses, restarts and cuts at any write. The test keeps its own account of where words from outside have come and of what each
// agent said last, and never asks Score for either.

const HOUR = 3_600_000
const nth = fc.nat({ max: 5 })
const of = <T extends string>(name: T) => fc.constant(name)
const WORDS = {
  done: 'It is built.\nTASK DONE',
  almost: 'TASK DONE, but the tests fail',
  partly: 'TASK PARTLY: the tests',
  couldnt: 'TASK COULD NOT: no such file',
  question: 'TASK QUESTION: Which color? | Blue',
  nothing: 'All done!',
} as const
type Word = keyof typeof WORDS
const word = fc.constantFrom<Word[]>('done', 'done', 'done', 'almost', 'partly', 'couldnt', 'question', 'question', 'nothing') // prettier-ignore
const when = fc.record({
  inMs: fc.option(fc.integer({ min: 2_000, max: 5 * HOUR }), { nil: undefined, freq: 2 }),
  after: fc.uniqueArray(nth, { maxLength: 2 }),
  rule: fc.constantFrom('done' as const, 'ended' as const),
})
const op = fc.oneof(
  { weight: 2, arbitrary: fc.record({ do: of('ask') }) },
  { weight: 6, arbitrary: fc.record({ do: of('own'), who: fc.constantFrom('lead', 'lead', 'builder'), when }) }, // prettier-ignore
  { weight: 10, arbitrary: fc.record({ do: of('give'), i: nth, to: fc.constantFrom(...TEAM), when }) }, // prettier-ignore
  {
    weight: 4,
    arbitrary: fc.record({ do: of('wait'), to: fc.constantFrom(...TEAM), early: fc.boolean() }),
  },
  { weight: 3, arbitrary: fc.record({ do: of('mail'), i: nth }) },
  { weight: 16, arbitrary: fc.record({ do: of('end'), i: nth, word }) },
  { weight: 1, arbitrary: fc.record({ do: of('break'), i: nth }) },
  { weight: 14, arbitrary: fc.record({ do: of('answer'), i: nth }) },
  { weight: 8, arbitrary: fc.record({ do: of('press'), i: nth, button: nth, now: fc.boolean() }) },
  { weight: 3, arbitrary: fc.record({ do: of('stop'), i: nth }) },
  { weight: 2, arbitrary: fc.record({ do: of('hold'), i: nth, on: fc.boolean() }) },
  { weight: 2, arbitrary: fc.record({ do: of('pause'), who: fc.constantFrom('lead', ...TEAM), on: fc.boolean() }) }, // prettier-ignore
  { weight: 4, arbitrary: fc.record({ do: fc.constantFrom('pass' as const, 'off' as const), ms: fc.integer({ min: 1, max: 14 * HOUR }) }) }, // prettier-ignore
  { weight: 2, arbitrary: fc.record({ do: of('crash'), left: fc.integer({ min: 1, max: 4 }), stored: fc.boolean() }) }, // prettier-ignore
)
type Op = typeof op extends fc.Arbitrary<infer T> ? T : never
const met = { asksOutside: 0, asksAfter: 0, byItself: 0, byTime: 0, byPerson: 0, giverAnswered: 0, giverWaits: 0, stoppedWaiting: 0, done: 0, unclear: 0, ended: 0, retried: 0, late: 0 } // prettier-ignore

interface Line {
  id: string
  n: number
  author: string
  kind: string
}

class Account {
  /** The jobs that words from outside have come to. */
  readonly outside = new Set<string>()
  /** Work that an agent gave out: whether its own chat held such words then, and its time. */
  readonly given = new Map<string, { marked: boolean; at: string | null }>()
  /** Whether the last reply in a task's job was a success said clearly. */
  readonly clear = new Map<string, boolean>()
  #told = 0
  #seen = new Map<string, number>()
  readonly w: HomeWorld
  constructor(w: HomeWorld) {
    this.w = w
  }
  rowOf(turn: Running) {
    return this.w.db.sqlite
      .prepare('SELECT job_id AS job, state FROM message_runs WHERE turn_id = ?')
      .get(turn.turnId) as { job: string; state: string }
  }
  /** The task whose work the job is, by the job alone. */
  taskIn = (job: string) => this.w.tasks().findLast((task) => task.job_id === job)
  /** Its giver's words, or those of what it waited for, are in it. */
  marked = (id: string): boolean => {
    const job = this.w.task(id).job_id
    const one = this.given.get(id)
    return one?.marked === true || (job !== null && this.outside.has(job))
  }
  /** What it waited for, without what the person took off with "Start now". */
  #parents = (id: string) =>
    this.w.db.sqlite
      .prepare('SELECT depends_on AS id FROM score_task_links WHERE task_id = ?')
      .all(id)
      .map((row) => String(row['id']))
  #lines(): Line[] {
    return this.w.db.sqlite
      .prepare('SELECT task_id AS id, n, author, kind FROM score_task_activity ORDER BY task_id, n')
      .all() as unknown as Line[]
  }
  look(): void {
    const { w } = this
    const lines = Map.groupBy(this.#lines(), ({ id }) => id)
    for (const [id, all] of lines) {
      const task = w.task(id)
      const begins = all.flatMap(({ kind }, i) => (kind === 'begin' ? [i] : []))
      const seen = this.#seen.get(id) ?? 0
      for (const [i, at] of begins.entries()) {
        if (i < seen) continue
        const between = all.slice(i === 0 ? 0 : begins[i - 1]! + 1, at)
        const pressed = between.some(({ author, kind }) => author === 'you' && kind !== 'create')
        const answered = between.some(({ kind }) => kind === 'answer')
        // Each start has a reason of its own: the person's, or the giver's answer.
        if (i > 0) {
          expect(pressed || answered, `${id} started again by itself`).toBe(true)
          met.retried += 1
        }
        const given = this.given.get(id)
        const before = this.#parents(id).some(this.marked)
        if (given && !pressed && i === 0) {
          expect(given.marked, `${id} started by itself after words from outside`).toBe(false)
          expect(before, `${id} started by itself after a task with words from outside`).toBe(false)
          met[given.at === null ? 'byItself' : 'byTime'] += 1
        }
        if (pressed) met.byPerson += 1
        if (given?.marked || before) this.outside.add(task.job_id!)
        this.clear.set(id, false)
      }
      this.#seen.set(id, begins.length)
      // Done is what the person called done, or what its agent said clearly.
      if (task.status === 'done') {
        const last = all.findLast(({ kind }) => ['finish', 'complete'].includes(kind))!
        if (last.kind === 'finish') {
          expect(this.clear.get(id), `${id} is done without a clear success`).toBe(true)
          met.done += 1
        }
      }
      if (task.need === 'unclear') met.unclear += 1
      if (task.late_at !== null) met.late += 1
      if (task.asks_start === 'outside') {
        const { marked = false } = this.given.get(id) ?? {}
        met[marked ? 'asksOutside' : 'asksAfter'] += 1
      }
    }
    this.hear()
  }
  /** A result that is told brings along what its work had read. */
  hear(): void {
    const told = this.w.db.sqlite
      .prepare(
        "SELECT input, job_id FROM message_runs WHERE agent_id = 'lead' AND input LIKE 'This is what came of%' ORDER BY rowid",
      ) // prettier-ignore
      .all() as { input: string; job_id: string }[]
    for (const { input, job_id } of told.slice(this.#told))
      for (const [, n] of input.matchAll(/^T-(\d+) \(/gm))
        if (this.marked(this.w.tasks().find((task) => task.n === Number(n))!.id))
          this.outside.add(job_id)
    this.#told = told.length
  }
}

const viewOf = (w: HomeWorld, id: string) => getTask(w.db.sqlite, id, w.tick())!
/** Why a task that isn't over stands still, as its card says it. Null: nobody could tell. */
function reasonOf(w: HomeWorld, task: TaskSummary): string | null {
  if (task.need) return NEED_BUTTONS[task.need.kind].length && task.need.why ? 'needs you' : null
  if (task.badge?.kind === 'waits_for_work')
    return task.gaveOut?.length ? `waits for ${task.gaveOut.map(({ key }) => key).join()}` : null
  if (task.badge?.kind === 'stopped') return 'stopped'
  if (task.hermesStatus === 'scheduled') return 'paused'
  if (task.hermesStatus !== 'todo') return null
  if (!task.start?.wanted) return 'the person starts it'
  if (task.start.at !== null) return `at ${task.start.at}`
  return task.start.after.length ? `after ${task.start.after.map(({ key }) => key).join()}` : null
}

const allowed = <T>(work: () => T): T | null => {
  try {
    return work()
  } catch (error) {
    if (!(error instanceof HttpError)) throw error
    return null
  }
}
const ACTIONS: Partial<Record<TaskButton, TaskActionName>> = { start: 'start', answer: 'answer', request_changes: 'request_changes', complete: 'complete', leave: 'leave', unblock: 'unblock' } // prettier-ignore

async function play(ops: Op[]): Promise<void> {
  const w = homeWorld()
  w.engine('score')
  const mine = new Account(w)
  const at = <T>(list: readonly T[], i: number): T | undefined => list[i % Math.max(1, list.length)]
  const lead = (i: number) =>
    at(
      w.active().filter(({ agentId }) => agentId === 'lead'),
      i,
    )
  const timesOf = ({ inMs, after, rule }: Extract<Op, { do: 'give' }>['when']) => ({
    at: inMs === undefined ? null : new Date(Date.parse(w.tick()) + inMs).toISOString(),
    after: [...new Set(after.flatMap((i) => w.tasks().at(-1 - i)?.id ?? []))],
    rule,
  })
  const end = (turn: Running, how: Word | 'failed') => {
    const task = mine.taskIn(mine.rowOf(turn).job)
    if (task) {
      const out = [...mine.given.keys()].some((id) => {
        const row = w.db.sqlite.prepare('SELECT job_id FROM passed_tasks WHERE task_id = ?').get(id)
        return row?.['job_id'] === task.job_id && ['ready', 'running'].includes(w.status(id))
      })
      mine.clear.set(task.id, how === 'done' && !out)
    }
    w.end(turn, how === 'failed' ? 'failed' : 'completed', how === 'failed' ? 'It broke.' : WORDS[how]) // prettier-ignore
  }
  try {
    for (const one of ops) {
      w.dispatch()
      if (one.do === 'ask') w.talk('lead', 'Do it')
      else if (one.do === 'own') {
        const { at: time, after, rule } = timesOf(one.when)
        allowed(() => w.create({ assignee: one.who, when: { ...(time === null ? {} : { at: time }), after, rule } })) // prettier-ignore
      } else if (one.do === 'give') {
        if (!lead(0)) w.talk('lead', 'Do it')
        w.dispatch()
        const turn = lead(one.i)
        if (turn) {
          const { at: time, after, rule } = timesOf(one.when)
          const marked = mine.outside.has(mine.rowOf(turn).job)
          const more = { ...(time === null ? {} : { startAt: time }), ...(after.length ? { dependsOn: after, startRule: rule } : {}) } // prettier-ignore
          const made = await w.give(turn, { title: 'Look', agentId: one.to, ...more })
          if (typeof made !== 'string') mine.given.set(made.id, { marked, at: time })
        }
      } else if (one.do === 'wait') {
        // The lead gives work out from a task of its own, and ends its turn. `early`: it had called its task done before.
        const { id } = w.create({ assignee: 'lead' })
        await w.wake()
        w.dispatch()
        const turn = w.active().find((turn) => mine.rowOf(turn).job === w.task(id).job_id)
        if (turn) {
          if (one.early) w.say(turn, 'finish', 'All done.')
          const made = await w.give(turn, { title: 'Look', agentId: one.to })
          if (typeof made !== 'string') mine.given.set(made.id, { marked: false, at: null })
          end(turn, 'nothing')
          if (typeof made === 'string') mine.clear.set(id, one.early)
        }
      } else if (one.do === 'mail') {
        // Most often what works for the lead reads it, and not the lead itself.
        const others = w.active().filter(({ agentId }) => agentId !== 'lead')
        const turn = at(one.i > 0 && others.length ? others : w.active(), one.i)
        if (turn) {
          const { job } = mine.rowOf(turn)
          w.db.tx((tx) => noteStrangers(tx, { jobId: job }))
          mine.outside.add(job)
        }
      } else if (one.do === 'end' || one.do === 'break') {
        const turn = at(w.active(), one.i)
        if (turn) end(turn, one.do === 'end' ? one.word : 'failed')
      } else if (one.do === 'answer') {
        const task = at(w.tasks().filter((task) => task.asks_giver), one.i) // prettier-ignore
        const giver = task && w.db.sqlite.prepare('SELECT job_id FROM passed_tasks WHERE task_id = ?').get(task.id)!['job_id'] // prettier-ignore
        // Now and then another chat of the lead tries it.
        const turn = w.active().find((turn) => turn.agentId === 'lead' && (one.i === 0 || mine.rowOf(turn).job === giver)) // prettier-ignore
        if (turn && task) {
          const caller = { agentId: 'lead', via: 'engine', runId: turn.runId, reply: 'r', assertOpen: () => undefined } as Caller // prettier-ignore
          let works = true
          try {
            await GIVEN_TOOLS[0]!.run(caller, { taskId: task.id, answer: 'Blue' }, { ingest: w.ingest } as unknown as HandlerDeps) // prettier-ignore
          } catch (error) {
            if (!(error instanceof HttpError)) throw error
            works = false
          }
          if (works) {
            met.giverAnswered += 1
            expect(mine.rowOf(turn).job, 'another chat answered').toBe(giver)
            expect([mine.outside.has(giver as string), mine.marked(task.id)], 'words from outside answered').toEqual([false, false]) // prettier-ignore
          }
        }
      } else if (one.do === 'press') {
        const waits = w.tasks().map(({ id }) => viewOf(w, id)).filter(({ need }) => need !== null) // prettier-ignore
        const task = at(waits, one.i)
        const button = task && at(NEED_BUTTONS[task.need!.kind], one.button)
        const action = button && ACTIONS[button]
        if (!task) continue
        if (action)
          allowed(() => w.act(task.id, one.now && action === 'start' ? 'start_now' : action, 'Blue', task.column)) // prettier-ignore
        else if (button === 'give')
          allowed(() => (w.patch(task.id, { assignee: 'designer' }), w.act(task.id, 'unblock')))
      } else if (one.do === 'stop') {
        // Most often one that only waits, which has no turn to stop.
        const waits = w.running().filter((task) => task.waits)
        const task = at(one.i > 0 && waits.length ? waits : w.running(), one.i)
        if (task) {
          if (task.waits) met.stoppedWaiting += 1
          const { running } = w.db.tx((tx) => stopTask(tx, task.id, w.tick()))
          mine.clear.set(task.id, false)
          for (const { runId } of running)
            w.end(
              w.active().find((turn) => turn.runId === runId)!,
              'cancelled',
              'stopped',
            )
        }
      } else if (one.do === 'hold') {
        const task = at(w.tasks(), one.i)
        if (task && (!one.on || task.status !== 'running'))
          allowed(() => w.act(task.id, one.on ? 'schedule' : 'unblock'))
      } else if (one.do === 'pause') w.pause(one.who, one.on)
      else if ('ms' in one) {
        w.h.skip(one.ms)
        if (one.do === 'off') await w.restart()
      } else await w.crash(one.left, one.stored)
      await w.wake()
      mine.look()
      for (const task of w.tasks()) if (task.waits) met.giverWaits += 1
    }
    // Nobody is paused any more, and every turn that comes ends: whatever stands still then says why.
    for (const who of ['lead', ...TEAM]) w.pause(who, false)
    for (let quiet = 0, i = 0; quiet < 3 && i < 200; i += 1) {
      await w.wake()
      mine.look()
      w.dispatch()
      const [turn] = w.active()
      quiet = turn ? 0 : quiet + 1
      if (turn) end(turn, 'nothing')
    }
    for (const { id, status, ended_at, completed_at } of w.tasks()) {
      if (ended_at !== null && completed_at === null) met.ended += 1
      if (['done', 'archived'].includes(status)) continue
      const task = viewOf(w, id)
      expect(reasonOf(w, task), `${id} hangs: ${JSON.stringify(task)}`).not.toBeNull()
    }
    expect(w.errors).toEqual([])
  } finally {
    await w.close()
  }
}

test('whatever comes together: no task starts twice, or by itself after words from outside; none hangs without a reason; none is done without a clear success', async () => {
  await fc.assert(
    fc.asyncProperty(fc.array(op, { minLength: 15, maxLength: 60, size: 'max' }), play),
    { numRuns: 120 },
  )
  for (const [what, times] of Object.entries(met)) expect(times, what).toBeGreaterThan(5)
}, 240_000)
