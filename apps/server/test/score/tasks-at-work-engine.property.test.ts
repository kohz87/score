import { ENGINE_CAPABILITIES } from '@score/contract'
import fc from 'fast-check'
import { setTimeout as wait } from 'node:timers/promises'
import { afterAll, afterEach, beforeAll, expect, test } from 'vitest'
import type { ScoreDb } from '../../src/db/index.ts'
import { attachRunMessage, completeRunMessage } from '../../src/domain/message-runs.ts'
import { insertRoom } from '../../src/domain/rooms.ts'
import { RoutingDispatcher } from '../../src/domain/routing-dispatch.ts'
import { taskAction } from '../../src/domain/score-tasks/actions.ts'
import { readTaskRow } from '../../src/domain/score-tasks/rows.ts'
import { taskRunner } from '../../src/domain/score-tasks/runner.ts'
import { createTask } from '../../src/domain/score-tasks/store.ts'
import { enginePort } from '../../src/engines/registry.ts'
import type { HermesPort } from '../../src/hermes/index.ts'
import type { Ingest } from '../../src/hub/ingest.ts'
import type { FakeStep } from '../../src/runtimes/score/fake-provider.ts'
import { scoreCan } from '../engines/score-can.ts'
import { AT, copyOf, engineOn, engineSuite, rows, USAGE } from './engine-helpers.ts'

// Tasks at work with the real dispatcher, Score's own engine (its model made up) and a made-up Hermes, killed at any commit.

engineSuite()
const score = ENGINE_CAPABILITIES.score as { tasks: boolean }
const { tasks } = score
let back: () => void
beforeAll(() => {
  back = scoreCan(true)
  score.tasks = true
})
afterAll(() => {
  back()
  score.tasks = tasks
})
const closing: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const close of closing.splice(0)) await close()
})

const SCORE_AGENTS = ['builder', 'reviewer']
/** It has no profile, so Hermes runs it. */
const HERMES_AGENT = 'helper'

function hermes(db: ScoreDb, ingest: Ingest): Partial<HermesPort> {
  let n = 0
  return {
    executionHold: () => null,
    async startRun({ agentId, turnId }) {
      const runId = `hermes-${process.pid}-${turnId}-${(n += 1)}`
      await ingest.submit({
        ...{ source: 'fake', identity: `start:${runId}` },
        apply({ sqlite, now }) {
          sqlite
            .prepare(
              `INSERT INTO runs (id, profile, origin, status, started_at, updated_at, score_turn_id, runtime)
               VALUES (?, ?, 'score', 'running', ?, ?, ?, 'hermes')`,
            )
            .run(runId, agentId, now, now, turnId!)
          return attachRunMessage(sqlite, turnId!, runId, now)
        },
      })
      void endHermes(ingest, runId)
      return { runId }
    },
  } as Partial<HermesPort>
}
async function endHermes(ingest: Ingest, runId: string) {
  await wait(1)
  await ingest
    .submit({
      ...{ source: 'fake', identity: `end:${runId}` },
      apply({ sqlite, now }) {
        sqlite
          .prepare(
            "UPDATE runs SET status = 'completed', ended_at = ?, output = 'Done.' WHERE id = ?",
          )
          .run(now, runId)
        return completeRunMessage(sqlite, runId, now, { output: 'Done.', reply: 'Done.' })
      },
    })
    .catch(() => undefined) // The server it belonged to is gone.
}

const script = (request: { messages: unknown }): FakeStep[] => {
  const said = JSON.stringify(request.messages)
  return said.includes('Break') && said.lastIndexOf('Break') > said.lastIndexOf('Build')
    ? [{ fail: 'auth' }]
    : [
        { event: { kind: 'text', text: 'Do' } },
        { wait: 1 },
        { event: { kind: 'text', text: 'ne.' } },
        { event: { kind: 'finish', reason: 'stop', calls: [], usage: USAGE, state: null } },
      ]
}

/** A server on this database: recovered in the order of RT.R5-7, then awake whenever something was committed. */
async function serve({ db, ingest }: { db: ScoreDb; ingest: Ingest }) {
  const errors: unknown[] = []
  const onError = (error: unknown) => void errors.push(error)
  const { engine } = engineOn({ db, ingest }, { scripts: script, onError })
  const port = enginePort({ port: hermes(db, ingest), db, score: engine })
  await engine.recover()
  // Hermes' own runs went on without the server.
  for (const row of rows(db, "SELECT id FROM runs WHERE runtime = 'hermes' AND status = 'running'"))
    void endHermes(ingest, String(row['id']))
  const runner = taskRunner({
    ...{ db, ingest, onError, dispatch: () => dispatcher.kick() },
    facts: () => ({ mayStart: () => null, hasTools: () => false, hold: null }),
  })
  await runner.recover()
  const dispatcher: RoutingDispatcher = new RoutingDispatcher(db, ingest, port, onError)
  ingest.onCommitted((events) => {
    if (events.some((event) => event.type === 'message.completed')) void runner.wake()
  })
  dispatcher.kick()
  void runner.wake()
  const close = async () => {
    await runner.close()
    await dispatcher.close()
    await engine.close()
  }
  closing.push(close)
  return { errors, wake: () => runner.wake() }
}

const atRest = (db: ScoreDb) =>
  !rows(db, "SELECT 1 FROM score_tasks WHERE status IN ('ready', 'running')").length &&
  !rows(db, "SELECT 1 FROM message_runs WHERE state IN ('pending', 'active')").length
async function rest(db: ScoreDb, wake: () => Promise<void>, errors: unknown[]) {
  for (let i = 0; i < 1500; i += 1) {
    if (atRest(db)) return
    if (i % 20 === 19) await wake()
    await wait(4)
  }
  throw new Error(JSON.stringify([errors.map(String), rows(db, 'SELECT * FROM score_tasks')]))
}

const plan = fc.array(
  fc.record({
    assignee: fc.constantFrom(...SCORE_AGENTS, HERMES_AGENT),
    group: fc.boolean(),
    breaks: fc.nat({ max: 5 }).map((n) => n === 0),
    parent: fc.option(fc.nat({ max: 4 }), { nil: null }),
  }),
  { minLength: 3, maxLength: 5 },
)

test('killed at any commit and started again: every task ends, none is tried twice, and only cut ones are blocked for it', async () => {
  let cut = 0
  await fc.assert(
    fc.asyncProperty(plan, fc.integer({ min: 1, max: 40 }), async (steps, kill) => {
      const first = copyOf()
      insertRoom(
        first.db.sqlite,
        {
          ...{ id: 'team', name: '#team', kind: 'room', leadAgentId: 'builder' },
          members: [...SCORE_AGENTS, HERMES_AGENT],
        },
        AT,
      )
      first.db.sqlite.exec("UPDATE rooms SET routing = 'exchanges' WHERE id = 'team'")
      const ids: string[] = []
      for (const { assignee, group, breaks, parent } of steps)
        ids.push(
          first.db.tx((sqlite) =>
            createTask(
              sqlite,
              {
                ...{ title: breaks ? 'Break it' : 'Build it', assignee, wanted: true },
                ...{ createdBy: 'you', origin: 'plan', ...(group ? { roomId: 'team' } : {}) },
                dependsOn: parent === null || !ids.length ? [] : [ids[parent % ids.length]!],
              },
              AT,
            ),
          ).task.id,
        )
      // What is on disk after the n-th commit is what the next server finds.
      let left = kill
      let second: ReturnType<typeof copyOf> | undefined
      first.ingest.onCommitted(() => {
        if ((left -= 1) === 0) second = copyOf(first.db)
      })
      const one = await serve(first)
      const settled = (db: ScoreDb) => {
        for (const row of rows(
          db,
          `SELECT id FROM score_tasks WHERE status = 'todo' AND NOT EXISTS (
             SELECT 1 FROM score_task_links l JOIN score_tasks t ON t.id = l.depends_on
             WHERE l.task_id = score_tasks.id AND t.completed_at IS NULL)`,
        ))
          expect(row, 'may start and doesn’t').toBeUndefined()
        const starts = rows(
          db,
          "SELECT task_id, count(*) AS n FROM score_task_activity WHERE kind = 'begin' GROUP BY task_id",
        )
        for (const { n } of starts) expect(n).toBe(1)
        const opened = rows(db, "SELECT parts FROM messages WHERE author_kind = 'you'")
        expect(new Set(opened.map((row) => row['parts'])).size).toBe(opened.length)
        expect(opened.length).toBe(starts.length)
      }
      await rest(first.db, one.wake, one.errors)
      settled(first.db)
      if (second) {
        const two = await serve(second)
        const { db } = second
        await rest(db, two.wake, two.errors)
        settled(db)
        // A plan's first step that waits for a person is accepted; only what was cut off differs from the first server.
        for (const [i, id] of ids.entries()) {
          const task = readTaskRow(db.sqlite, id)!
          if (task.note === 'Score restarted while this was running.') {
            cut += 1
            expect(steps[i]!.assignee).not.toBe(HERMES_AGENT)
            db.tx((sqlite) => taskAction(sqlite, { taskId: id, action: 'unblock' }, AT))
          }
        }
        // The person starts those again, and nothing else is in the way.
        await two.wake()
        await rest(db, two.wake, two.errors)
        const states = (of: ScoreDb) => ids.map((id) => readTaskRow(of.sqlite, id)!.status)
        expect(states(db)).toEqual(states(first.db))
        expect(two.errors).toEqual([])
      }
      expect(one.errors).toEqual([])
      for (const close of closing.splice(0)) await close()
    }),
    { numRuns: 80 },
  )
  expect(cut).toBeGreaterThan(2)
}, 120_000)
