import type { Engine, TaskColumn } from '@score/contract'
import { stageAction, turnById } from '../../src/domain/exchanges/actions.ts'
import { endJob } from '../../src/domain/exchanges/decisions.ts'
import { stopTurns, TurnToStopSchema } from '../../src/domain/exchanges/exchange-stops.ts'
import { defaultJobId } from '../../src/domain/job-sessions.ts'
import { completeRunMessage, reserveMessageRun } from '../../src/domain/message-runs.ts'
import { insertRoom, storeMessage } from '../../src/domain/rooms.ts'
import { queuedTurns } from '../../src/domain/routing-queue.ts'
import { taskAction, type TaskActionName } from '../../src/domain/score-tasks/actions.ts'
import { workOpen } from '../../src/domain/score-tasks/belongs.ts'
import type { TaskAnswer } from '../../src/domain/score-tasks/ending.ts'
import { readTaskRow, runningTasks, type TaskRow } from '../../src/domain/score-tasks/rows.ts'
import { taskRunner, type StartFacts } from '../../src/domain/score-tasks/runner.ts'
import {
  createTask,
  patchTask,
  type NewTask,
  type TaskChange,
} from '../../src/domain/score-tasks/store.ts'
import { noteAnswer } from '../../src/domain/score-tasks/tools.ts'
import { deriveTaskEvents } from '../../src/domain/tasks.ts'
import { startQueued } from '../../src/domain/work/queue.ts'
import { createIngest, type Observation } from '../../src/hub/ingest.ts'
import { AGENTS, exchangeHarness, type Running } from '../domain/exchange-harness.ts'

// Tasks at work, turn by turn: the real tables, queue and runner; the turns are played by hand, as a dispatcher and an
// engine would. A crash cuts the runner off at any of its writes.

export const TEAM = ['builder', 'reviewer', 'designer']
export const NOT_BEGUN: ReadonlySet<string> = new Set(['todo', 'ready', 'scheduled', 'blocked'])
type End = 'completed' | 'failed' | 'cancelled' | 'interrupted'

export function taskWorld() {
  const h = exchangeHarness()
  const { db, tick } = h
  insertRoom(
    db.sqlite,
    { id: 'other', name: '#other', kind: 'room', leadAgentId: 'lead', members: AGENTS },
    tick(),
  )
  const ingest = createIngest(db, {
    clock: () => Date.parse(tick()),
    deriveEvents: deriveTaskEvents,
  })
  const errors: unknown[] = []
  const facts: StartFacts = { mayStart: () => null, hasTools: () => true, hold: null }
  // How many writes the runner may still do, and whether the last of them is stored; null: it lives.
  let life: { left: number; stored: boolean } | null = null
  const dead = new Error('The server is gone')
  const submit = async (observation: Observation) => {
    if (life !== null) {
      if (life.left <= 0) throw dead
      life.left -= 1
      if (life.left === 0 && !life.stored) throw dead
    }
    const result = await ingest.submit(observation)
    if (life?.left === 0) throw dead
    return result
  }
  let dispatched = 0
  const make = () =>
    taskRunner({
      ...{ db, ingest: { submit }, facts: () => facts, dispatch: () => void (dispatched += 1) },
      clock: () => Date.parse(tick()),
      onError: (error) => {
        if (error !== dead) errors.push(error)
      },
    })
  let runner = make()
  const roomOfJob = (jobId: string) =>
    (db.sqlite.prepare('SELECT room_id FROM jobs WHERE id = ?').get(jobId) as { room_id: string })
      .room_id
  /** What the server does when a job ended: the chat's next call starts (`http/one-job.ts`). */
  let runtimeOfNew: Engine = 'hermes'
  const next = (roomId: string) => db.tx((sqlite) => startQueued(sqlite, roomId, tick()))

  const w = {
    ...{ h, db, tick, ingest, errors, facts },
    dispatched: () => dispatched,
    async close() {
      await ingest.close()
      h.close()
    },
    wake: () => runner.wake(),
    /** Cuts the pass off at its n-th write (stored or not), then starts the server again. */
    async crash(left: number, stored: boolean) {
      life = { left, stored }
      await runner.wake()
      await w.restart()
    },
    async restart(times = 1) {
      for (let i = 0; i < times; i += 1) {
        life = null
        runner = make()
        for (const turn of w.active())
          if (w.runtimeOf(turn.runId) === 'score') w.end(turn, 'interrupted', 'restarted')
        await runner.recover()
      }
    },
    create: (change: Partial<NewTask> = {}) =>
      db.tx(
        (sqlite) =>
          createTask(
            sqlite,
            {
              ...{ title: 'Task', createdBy: 'you', origin: 'person', assignee: 'builder' },
              ...{ wanted: true, ...change },
            },
            tick(),
          ).task,
      ),
    /** The person changes the task. */
    patch: (id: string, change: TaskChange) =>
      db.tx((sqlite) => patchTask(sqlite, id, change, tick()).task),
    act: (taskId: string, action: TaskActionName, text?: string, from?: TaskColumn) =>
      db.tx((sqlite) => taskAction(sqlite, { taskId, action, text, from }, tick())),
    /** The person's press below the whole text, for the version that stands there. */
    pressRead: (taskId: string, action: 'start' | 'unblock' = 'start', from?: TaskColumn) =>
      db.tx((sqlite) => taskAction(sqlite, { taskId, action, from, seen: readTaskRow(sqlite, taskId)!.updated_at }, tick())), // prettier-ignore
    task: (id: string): TaskRow => readTaskRow(db.sqlite, id)!,
    status: (id: string) => readTaskRow(db.sqlite, id)!.status,
    tasks: () =>
      (db.sqlite.prepare('SELECT id FROM score_tasks ORDER BY n').all() as { id: string }[]).map(
        ({ id }) => readTaskRow(db.sqlite, id)!,
      ),
    running: () => runningTasks(db.sqlite),
    open: (task: TaskRow) => workOpen(db.sqlite, task),
    waiting: (roomId?: string) =>
      db.sqlite
        .prepare(
          'SELECT id, room_id, trigger_id, webhook_id, opening FROM room_queue ORDER BY rowid',
        )
        .all()
        .filter((row) => roomId === undefined || row['room_id'] === roomId) as {
        id: string
        room_id: string
        trigger_id: string
        webhook_id: string
        opening: string
      }[],
    runtimeOf: (runId: string) =>
      (db.sqlite.prepare('SELECT runtime FROM runs WHERE id = ?').get(runId) as { runtime: string })
        .runtime,
    engine: (runtime: Engine) => (runtimeOfNew = runtime),
    /** Every turn that may start does. */
    dispatch(): Running[] {
      return queuedTurns(db.sqlite, tick()).map((row) => {
        const turn = h.start(row.agent_id, row.turn_id)
        db.sqlite
          .prepare('UPDATE runs SET runtime = ?, score_turn_id = ? WHERE id = ?')
          .run(runtimeOfNew, turn.turnId, turn.runId)
        return turn
      })
    },
    active: () =>
      db.sqlite
        .prepare(
          `SELECT turn_id AS turnId, run_id AS runId, agent_id AS agentId, '' AS capability FROM message_runs
           WHERE state = 'active' ORDER BY rowid`,
        )
        .all() as unknown as Running[],
    /** With the task's own tools. `finish` says that it is done as asked, unless `more` says otherwise. */
    say: (
      turn: Pick<Running, 'agentId' | 'runId'>,
      kind: TaskAnswer['kind'],
      text: string,
      more: Partial<TaskAnswer> = {},
    ) =>
      db.tx((sqlite) =>
        noteAnswer(
          sqlite,
          turn,
          { kind, text, ...(kind === 'finish' ? { outcome: 'done' as const } : {}), ...more },
          tick(),
        ),
      ),
    end(turn: Running, status: End = 'completed', text = 'Done.') {
      const now = tick()
      const good = status === 'completed'
      db.tx((sqlite) => {
        sqlite
          .prepare(
            'UPDATE runs SET status = ?, updated_at = ?, ended_at = ?, output = ?, error = ? WHERE id = ?',
          )
          .run(status, now, now, good ? text : null, good ? null : text, turn.runId)
        completeRunMessage(sqlite, turn.runId, now, {
          ...{ status, output: good ? text : '', reply: good ? text : null, error: text },
        })
      })
    },
    /** The turn hands its work to a teammate and ends. */
    handOff(turn: Running, to: string) {
      db.tx((sqlite) =>
        stageAction(
          sqlite,
          {
            ...{ turn: turnById(sqlite, turn.turnId)!, commandId: 'c1', channel: 'bridge' },
            action: { action: 'handoff', to, note: 'Yours.' },
          },
          tick(),
        ),
      )
      w.end(turn)
    },
    /** The person's Stop, in the chat of the job or on the turns that follow from a message. */
    stop(task: TaskRow) {
      const job = db.sqlite.prepare('SELECT is_default FROM jobs WHERE id = ?').get(task.job_id)
      const stopped = db.tx((sqlite) =>
        job?.['is_default'] === 0
          ? endJob(sqlite, task.job_id!, tick()).running
          : stopTurns(
              sqlite,
              sqlite
                .prepare(
                  `SELECT turn_id, state, run_id, agent_id FROM message_runs
                   WHERE chain_id = ? AND state IN ('pending', 'active')`,
                )
                .all(task.message_id)
                .map((row) => TurnToStopSchema.parse(row)),
              tick(),
            ),
      )
      for (const { runId } of stopped)
        w.end(
          w.active().find((turn) => turn.runId === runId)!,
          'cancelled',
          'stopped',
        )
      if (job?.['is_default'] === 0) next(roomOfJob(task.job_id!))
    },
    /** Only the mark; parking what is ready is `http/agent-pause.ts`' and tested there. */
    pause(agentId: string, on: boolean) {
      if (on)
        db.sqlite
          .prepare('INSERT OR IGNORE INTO agent_pauses (agent_id, paused_at) VALUES (?, ?)')
          .run(agentId, tick())
      else db.sqlite.prepare('DELETE FROM agent_pauses WHERE agent_id = ?').run(agentId)
    },
    /** The person writes in the agent's Direct chat; made on first use. */
    talk(agentId: string, text = 'By the way.') {
      const own = db.sqlite
        .prepare("SELECT id FROM rooms WHERE kind = 'direct' AND lead_agent_id = ?")
        .get(agentId) as { id: string } | undefined
      const roomId = own?.id ?? `dm-${agentId}`
      const now = tick()
      return db.tx((sqlite) => {
        if (!own)
          insertRoom(
            sqlite,
            {
              ...{ id: roomId, name: agentId, kind: 'direct' },
              ...{ leadAgentId: agentId, members: [agentId] },
            },
            now,
          )
        const id = crypto.randomUUID()
        storeMessage(
          sqlite,
          {
            ...{ id, roomId, author: { kind: 'you' }, to: [agentId], createdAt: now },
            ...{ parts: [{ kind: 'text', text }], streaming: false, refs: [] },
            jobId: defaultJobId(sqlite, roomId)!,
          },
          now,
        )
        reserveMessageRun(
          sqlite,
          {
            ...{ parentMessageId: id, roomId, agentId, chainId: id, hop: 0, input: text },
            agents: [agentId],
          },
          now,
        )
        return id
      })
    },
    next,
    /** How often each try of each task was started. */
    begun: () =>
      db.sqlite
        .prepare(
          "SELECT task_id AS id, count(*) AS n FROM score_task_activity WHERE kind = 'begin' GROUP BY task_id",
        )
        .all() as { id: string; n: number }[],
    /** The messages that opened work of the task. */
    openings: (n: number) =>
      db.sqlite
        .prepare("SELECT id FROM messages WHERE author_kind = 'you' AND parts LIKE ?")
        .all(`%This is task T-${n}.%`).length,
  }
  return w
}
export type TaskWorld = ReturnType<typeof taskWorld>
