import fc from 'fast-check'
import { expect, test } from 'vitest'
import { Orchestrator } from '../../src/domain/orchestration/executor.ts'
import { capacityUsed } from '../../src/domain/orchestration/executor-capacity.ts'
import { quotaUsed } from '../../src/domain/orchestration/executor-capacity.ts'
import { activeStepCounts } from '../../src/domain/orchestration/ops.ts'
import { byTurn } from '../helpers/scripted-lead.ts'
import '../helpers/fast-check-seed.ts'
import {
  agent,
  definition,
  edge,
  end,
  endRun,
  gate,
  join,
  start,
  stopWithoutProof,
  wfHarness,
  type Harness,
} from './wf-harness.ts'

// Whatever is damaged of a run and wherever its steps are: Stop, or its deadline, ends it within a few passes. Only work that
// nobody can prove to be over waits for the person, who can always answer for it; then the run ends too.

const of = (table: string, change: string) =>
  `UPDATE ${table} SET ${change} WHERE ${table === 'orchestrations' ? 'id' : 'orchestration_id'} = ?`
const DAMAGE = {
  acknowledgement: of('orchestrations', "acknowledgement = 'null'"),
  definition: of('wf_runs', "definition = '{}'"),
  plan: of('orchestrations', "plan = '{}'"),
  agents: of('orchestrations', "allowed_agents = '[7]'"),
  step: of('orc_steps', "after_steps = '{}'"),
  node: of('wf_nodes', "verdict = '{}'"),
  history: of('orc_history', "detail = '[]'"),
}
/** Where the first step is when the run is stopped. The ones after `failed` don't say whether its work is over. */
const PROVEN = ['gate', 'running', 'completed', 'failed'] as const
const NOT_PROVEN = ['cancelled', 'unproven', 'sending', 'unknown'] as const
type At = (typeof PROVEN)[number] | (typeof NOT_PROVEN)[number]
const some = fc.record({
  damage: fc.subarray(Object.keys(DAMAGE) as (keyof typeof DAMAGE)[], { minLength: 1 }),
  at: fc.constantFrom<At>(...PROVEN, ...NOT_PROVEN),
  by: fc.constantFrom('stop' as const, 'deadline' as const),
  restart: fc.constantFrom('never' as const, 'before' as const, 'after' as const),
})

const held = (id: string) => agent(id, { instruction: 'Wait [fake:hold]' })
const waiting = definition([gate('ok'), agent('a'), end()], [edge('ok', 'a'), edge('a', 'done')])
/** One of the two waits for the other's place. */
const working = definition(
  [held('a'), held('b'), join('both'), end()],
  [edge('a', 'both'), edge('b', 'both'), edge('both', 'done')],
)

/** Brings the first step to where it is to be. */
async function bring(h: Harness, id: string, at: At) {
  const running = () =>
    h.rows<{ run: string }>(
      `SELECT r.id AS run FROM orc_attempts a JOIN runs r ON r.id = a.run_id
       WHERE a.orchestration_id = ? AND a.state = 'running' AND r.status = 'running'`,
      id,
    )
  await h.until(() =>
    at === 'gate' ? h.rows('SELECT 1 FROM wf_gates').length > 0 : running().length > 0,
  )
  const run = running()[0]?.run
  if (at === 'unproven') stopWithoutProof(h)
  if (at === 'completed' || at === 'failed' || at === 'cancelled') return () => endRun(h, run!, at)
  const change = {
    sending: "state = 'send_started', run_id = NULL",
    unknown: "state = 'unknown', unknown_reason = 'crash_after_send_started', run_id = NULL",
  }[at as string]
  // As Score finds it after a crash: no word of what became of it.
  return () => {
    if (!change) return
    h.db.sqlite.prepare(`UPDATE orc_attempts SET ${change} WHERE run_id = ?`).run(run!)
    h.db.sqlite.prepare('UPDATE runs SET score_turn_id = NULL WHERE id = ?').run(run!)
    h.db.sqlite.prepare('UPDATE command_intents SET result = NULL WHERE result = ?').run(run!)
  }
}

/** Score after a restart. */
function another({ db, ingest, port, access, fence, scheduler, errors }: Harness) {
  const clock = () => scheduler.now()
  const onError = (error: unknown) => errors.push(error)
  return new Orchestrator({ db, ingest, port, access, fence, clock, retryMs: 1000, onError })
}

test(
  'Stop ends a run from any damage and any state, and gives its place back',
  { timeout: 180_000 },
  async () => {
    await fc.assert(
      fc.asyncProperty(some, async ({ damage, at, by, restart }) => {
        const h = await wfHarness()
        let orch = h.orch
        const again = async () => {
          await orch.close()
          orch = another(h)
          await orch.start()
        }
        const pass = async () => {
          await h.settle()
          orch.kick()
          await orch.idle()
        }
        const stands = () => orch.workflowSummary(id)
        /** How many passes it took, or that it waits for the person. */
        const ended = async () => {
          for (let n = 0; n < 12 && stands().endedAt === null; n++) await pass()
          return stands().status
        }
        const id = await start(h, at === 'gate' ? waiting : working, { maxConcurrentSteps: 1 })
        try {
          const settle = await bring(h, id, at)
          await settle()
          for (const what of damage) h.db.sqlite.prepare(DAMAGE[what]).run(id)
          // Only a crash leaves a send that nobody finishes.
          if (restart === 'before' || at === 'sending') await again()
          await pass()
          // A step that failed ends its run by itself, if the damage doesn't matter.
          const over = stands().endedAt !== null
          if (over) expect(at).toBe('failed')
          else if (by === 'stop') await orch.wfStop(id)
          else
            h.db.sqlite
              .prepare('UPDATE orchestrations SET deadline_at = ? WHERE id = ?')
              .run(new Date(h.scheduler.now()).toISOString(), id)
          if (restart === 'after') await again()

          if ((await ended()) === 'stopping') {
            expect(NOT_PROVEN).toContain(at)
            const attemptIds = stands().needsYou.flatMap((item) =>
              item.kind === 'unknown' ? [item.attemptId] : [],
            )
            expect(attemptIds).toHaveLength(1)
            await orch.wfAbandon(id, {
              attemptIds,
              acknowledge: true,
              orchestrationRevision: stands().revision,
            })
            await ended()
          }
          expect(stands()).toMatchObject({ status: over ? 'failed' : 'stopped', needsYou: [] })
          expect([activeStepCounts(h.db.sqlite).total, capacityUsed(h.db.sqlite)]).toEqual([0, 0])
        } finally {
          await orch.close()
          await h.close()
        }
      }),
      { numRuns: 60 },
    )
  },
)

// The same promise for whatever fails: any value in any column of the run, and any call on its road that fails from then on,
// each time. That may take as long as Score waits for the ordinary end, and then the person can always answer.

const TABLES = ['orchestrations', 'wf_runs', 'wf_nodes', 'wf_gates', 'orc_steps', 'orc_attempts', 'orc_history', 'orc_causes', 'runs', 'messages'] as const // prettier-ignore
/** What a row is found by and where it stands: with another value it is another row, one that stands elsewhere, or no longer to stop. */
const NAMES =
  /^(id|n|.*_id|kind|planner|status|state|phase|runtime|suspended|retired|abandoned_at|deadline_at|terminal_source|seq)$/
const VALUES = ['{}', '[]', 'null', '7', '"x"', '{', '', 'x', -1, 0, 1e15, 2n ** 60n, null] as const
const FAILS = ['observed', 'reconcileOne', 'accept', 'stepEnded', 'markUnknown', 'settle', 'endStopped', 'endRun', 'admitRun', 'upsertOf', 'readSummary', 'deliverStop', 'recordHandle', 'recordSendFailure', 'beginSend', 'waitsForPlace', 'recoverSends', 'repairRecoveredResults'] as const // prettier-ignore
const errors = { type: new TypeError('bug'), range: new RangeError('Invalid time value') }
const road = fc.record({
  kind: fc.constantFrom('lead' as const, 'workflow' as const),
  end: fc.constantFrom('none', 'completed', 'failed', 'cancelled', 'lost', 'sending'),
  damage: fc.array(fc.record({ column: fc.nat(), value: fc.constantFrom(...VALUES) }), { maxLength: 3 }), // prettier-ignore
  fails: fc.option(fc.constantFrom(...FAILS)),
  error: fc.constantFrom(...Object.values(errors)),
  by: fc.constantFrom('stop' as const, 'deadline' as const),
  /** Whether that happens while it still works, or only once it was asked to stop. */
  first: fc.constantFrom('harm' as const, 'stop' as const),
  restart: fc.boolean(),
})

/** One value in one column of the run's rows. The table may refuse it: then nothing is damaged. */
function harm(
  { db: { sqlite } }: Harness,
  id: string,
  column: number,
  value: string | number | bigint | null,
) {
  // prettier-ignore
  const columns = TABLES.flatMap((table) =>
    sqlite
      .prepare(`PRAGMA table_info(${table})`)
      .all()
      .map(({ name }) => ({ table, name: name as string })),
  ).filter(({ name }) => !NAMES.test(name))
  const { table, name } = columns[column % columns.length]!
  const mine = 'IN (SELECT %s FROM orc_attempts WHERE orchestration_id = ?)'
  const where =
    table === 'orchestrations'
      ? 'id = ?'
      : table === 'runs' || table === 'messages'
        ? `id ${mine.replace('%s', table === 'runs' ? 'run_id' : 'message_id')}`
        : 'orchestration_id = ?'
  try {
    sqlite.prepare(`UPDATE ${table} SET ${name} = ? WHERE ${where}`).run(value, id)
  } catch {
    // A value that Score could never have stored either.
  }
}

test(
  'a run that was asked to stop ends, or waits with an answer that is taken, whatever is damaged and whatever fails',
  { timeout: 600_000 },
  async () => {
    await fc.assert(
      fc.asyncProperty(road, async (one) => {
        const lead = one.kind === 'lead'
        const assign = byTurn({
          1: async (turn) => {
            await turn.call('orch.assign', { agent: 'builder', instruction: '[fake:hold] work' })
          },
        })
        const h = await wfHarness({ lead: { script: assign } })
        let orch = h.orch
        const broken = () => {
          if (!one.fails) return
          const road = orch as unknown as Record<string, (...args: never[]) => unknown>
          const isAsync = one.fails === 'deliverStop'
          road[one.fails] = () => {
            if (isAsync) return Promise.reject(one.error)
            throw one.error
          }
        }
        const pass = async () => {
          await h.settle()
          orch.kick()
          await orch.idle()
        }
        const passes = async (n: number) => {
          for (let i = 0; i < n && shown().endedAt === null; i++) {
            await h.scheduler.advance(110_000)
            await pass()
          }
        }
        const check = { command: 'true', workspace: '/tmp/repo', timeoutSec: 60, when: 'each_step' }
        const id = lead ? await h.create({ check } as never) : await start(h, working)
        const shown = () => (lead ? orch.summary(id) : orch.workflowSummary(id))
        try {
          const step = () =>
            h.rows<{ run: string }>(
              `SELECT r.id AS run FROM orc_attempts a JOIN runs r ON r.id = a.run_id
               WHERE a.kind = 'step' AND a.state = 'running' AND r.status = 'running'`,
            )
          await h.until(() => step().length > 0)
          const { run } = step()[0]!
          const stop = async () => {
            if (one.by === 'stop') return void (await (lead ? orch.stop(id) : orch.wfStop(id)))
            h.db.sqlite
              .prepare('UPDATE orchestrations SET deadline_at = ? WHERE id = ?')
              .run(new Date(h.scheduler.now()).toISOString(), id)
          }
          const hurt = async () => {
            if (['completed', 'failed', 'cancelled'].includes(one.end)) await endRun(h, run, one.end as 'failed') // prettier-ignore
            // As after a crash: what was sent has no word of what became of it.
            if (one.end === 'lost' || one.end === 'sending') {
              const state = one.end === 'lost' ? 'unknown' : 'send_started'
              h.db.sqlite
                .prepare('UPDATE orc_attempts SET state = ?, run_id = NULL WHERE run_id = ?')
                .run(state, run)
              h.db.sqlite.prepare('UPDATE runs SET score_turn_id = NULL WHERE id = ?').run(run)
              h.db.sqlite
                .prepare('UPDATE command_intents SET result = NULL WHERE result = ?')
                .run(run)
            }
            for (const { column, value } of one.damage) harm(h, id, column, value)
            broken()
            // Nothing of it is in the way of the others: every run is still listed, and there is room for more.
            expect([orch.list().items.length, orch.workflowRuns().items.length]).toEqual(
              lead ? [1, 0] : [0, 1],
            )
            expect(quotaUsed(h.db.sqlite)).toBeLessThanOrEqual(before)
          }
          const before = quotaUsed(h.db.sqlite) + 1e6
          if (one.first === 'harm') {
            await hurt()
            await pass()
          }
          if (shown().endedAt === null) await stop()
          if (one.first === 'stop') await hurt()
          if (one.restart) {
            await orch.close()
            orch = another(h)
            broken()
            await orch.start()
          }
          await passes(7)
          if (shown().endedAt === null) {
            const { status, needsYou, revision } = shown()
            expect(status).toBe('stopping')
            const attemptIds = needsYou.flatMap((item) => (item.kind === 'unknown' ? [item.attemptId] : [])) // prettier-ignore
            expect(attemptIds).not.toEqual([])
            const answer = { attemptIds, acknowledge: true as const, orchestrationRevision: revision } // prettier-ignore
            await (lead ? orch.abandon(id, answer) : orch.wfAbandon(id, answer))
            await passes(2)
          }
          expect(shown().endedAt).not.toBeNull()
          expect(['stopped', 'failed']).toContain(shown().status)
          expect(activeStepCounts(h.db.sqlite).total).toBe(0)
          // Whatever failed, only this run had it.
          expect(h.rows('SELECT fenced FROM orc_global')).toEqual([{ fenced: 0 }])
        } finally {
          await orch.close()
          await h.close()
        }
      }),
      { numRuns: Number(process.env.STOP_RUNS ?? 40) },
    )
  },
)
