import type { ScoreDb } from '../../../src/db/index.ts'
import { closeWork } from '../../../src/domain/work/close-work.ts'
import { endJob } from '../../../src/domain/exchanges/decisions.ts'
import { insertRoom } from '../../../src/domain/rooms.ts'
import { triggerWork } from '../../../src/domain/triggers/trigger-work.ts'
import type { WorkKind, WorkKindName, WorkKinds } from '../../../src/domain/work/kinds.ts'
import { FROM_TRIGGER_SQL, HOLDS_LINE_SQL } from '../../../src/domain/work/holds-line.ts'
import { startQueued, takeCall } from '../../../src/domain/work/queue.ts'
import type { WorkCall } from '../../../src/domain/work/start-work.ts'
import { AGENTS, exchangeHarness } from '../exchange-harness.ts'

export const TRIGGER = `trg_${'a'.repeat(24)}`

export function storeTrigger(db: ScoreDb, id: string, now: string) {
  db.sqlite
    .prepare(
      `INSERT INTO triggers (id, name, app, secret_sealed, mapping, template, report_back, created_at, updated_at)
       VALUES (?, 'Ask', 'Portal', 'sealed', '{"ref":"ref"}', 'Answer', '{"mode":"off"}', ?, ?)`,
    )
    .run(id, now, now)
}

/** A repeating job as RT.R5-3 will know it, in memory. */
export interface Repeating {
  agentId: string
  on: boolean
}
/** A task as RT.R5-5 will know it, in memory. */
export interface Task {
  agentId: string
  status: 'todo' | 'ready' | 'running' | 'ended'
  tries: number
}
interface Begun {
  key: string
  kind: WorkKindName
  roomId: string
  jobId: string
  messageId: string
}

export const keyOf = (call: { startedBy: string; callId: string }) =>
  `${call.startedBy}/${call.callId}`

/** Two group chats (`team`, `other`) and builder's Direct chat (`dm`), with stand-ins for the kinds of R5-3 and R5-5. */
export function workWorld() {
  const h = exchangeHarness()
  const { db, tick } = h
  insertRoom(
    db.sqlite,
    { id: 'other', name: '#other', kind: 'room', leadAgentId: 'lead', members: AGENTS },
    tick(),
  )
  insertRoom(
    db.sqlite,
    { id: 'dm', name: 'builder', kind: 'direct', leadAgentId: 'builder', members: ['builder'] },
    tick(),
  )
  storeTrigger(db, TRIGGER, tick())
  const jobs = new Map<string, Repeating>()
  const tasks = new Map<string, Task>()
  const begun: Begun[] = []
  const dropped = new Map<string, string>()
  const noting = (kind: WorkKindName, own: WorkKind): WorkKind => ({
    wanted: (...args) => own.wanted(...args),
    started(sqlite, call, made, now) {
      begun.push({ key: keyOf(call), kind, roomId: call.roomId, ...made })
      return own.started(sqlite, call, made, now)
    },
    dropped(sqlite, call, why, now) {
      dropped.set(keyOf(call), why.by === 'person' ? 'skipped' : why.reason)
      return own.dropped(sqlite, call, why, now)
    },
  })
  const schedule: WorkKind = {
    wanted(_, { startedBy }) {
      const job = jobs.get(startedBy)!
      return job.on ? { agentId: job.agentId, spendCapUsd: null } : { dropped: 'Turned off.' }
    },
    started: () => [],
    dropped: () => [],
  }
  const task: WorkKind = {
    wanted(_, { startedBy, callId }) {
      const own = tasks.get(startedBy)!
      const busy = [...tasks.values()].some(
        (other) => other.status === 'running' && other.agentId === own.agentId,
      )
      return own.status === 'ready' && callId === String(own.tries + 1) && !busy
        ? { agentId: own.agentId, spendCapUsd: null }
        : { dropped: 'Not ready any more.' }
    },
    started(_, { startedBy }) {
      const own = tasks.get(startedBy)!
      own.status = 'running'
      own.tries += 1
      return []
    },
    dropped(_, { startedBy }, why) {
      if (why.by === 'person') tasks.get(startedBy)!.status = 'todo'
      return []
    },
  }
  const kinds: WorkKinds = {
    trigger: noting('trigger', triggerWork),
    schedule: noting('schedule', schedule),
    task: noting('task', task),
  }

  const w = {
    ...{ h, db, tick, jobs, tasks, begun, dropped, kinds },
    close: () => h.close(),
    call(kind: WorkKindName, startedBy: string, callId: string, roomId: string): WorkCall {
      const agentId =
        kind === 'trigger'
          ? null
          : (kind === 'schedule' ? jobs.get(startedBy)! : tasks.get(startedBy)!).agentId
      return {
        ...{ kind, startedBy, callId, roomId, agentId },
        ...{ title: `Work ${callId}`, opening: `Do ${keyOf({ startedBy, callId })}.` },
        source: {
          ...{ app: kind, ref: callId, title: null, link: null, triggerId: startedBy },
          missing: [],
        },
        spendCapUsd: kind === 'trigger' ? 5 : null,
      }
    },
    take: (call: WorkCall) => db.tx((sqlite) => takeCall(sqlite, call, tick(), { kinds })),
    /** What the server does when a job ends: the chat's next call starts. */
    next: (roomId: string) => db.tx((sqlite) => startQueued(sqlite, roomId, tick(), { kinds })),
    /** What R5-3 and R5-5 do once nothing of the work runs: the result is stored (here: nowhere) and the job closes. */
    settle(jobId: string) {
      const drafts = db.tx((sqlite) => closeWork(sqlite, jobId, tick()))
      if (drafts.length) w.next(roomOf(jobId))
      return drafts
    },
    stop(jobId: string) {
      db.tx((sqlite) => endJob(sqlite, jobId, tick()))
      w.next(roomOf(jobId))
    },
    state: (jobId: string) =>
      (db.sqlite.prepare('SELECT state FROM jobs WHERE id = ?').get(jobId) as { state: string })
        .state,
    waiting: (roomId: string) =>
      db.sqlite
        .prepare(
          'SELECT id, trigger_id, webhook_id FROM room_queue WHERE room_id = ? ORDER BY rowid',
        )
        .all(roomId) as { id: string; trigger_id: string; webhook_id: string }[],
    active: (roomId: string) =>
      (
        db.sqlite
          .prepare(
            `SELECT id FROM jobs WHERE room_id = ? AND is_default = 0 AND deleted_at IS NULL
               AND state IN ('open', 'working', 'waiting_on_you')`,
          )
          .all(roomId) as { id: string }[]
      ).map((row) => row.id),
  }
  /**
   * Of the active ones, those the next work waits for: a call that broke off gives way (RT.U3-18). In a Direct chat a task has a
   * job of its own too since RT.U5-6, but nothing waits for it there.
   */
  const holding = (roomId: string) =>
    db.sqlite
      .prepare(
        `SELECT j.id FROM jobs j JOIN rooms o ON o.id = j.room_id
         WHERE j.room_id = ? AND (o.role != 'direct' OR (${FROM_TRIGGER_SQL})) AND ${HOLDS_LINE_SQL}`,
      )
      .all(roomId)
      .map((row) => String(row['id']))
  const roomOf = (jobId: string) =>
    (db.sqlite.prepare('SELECT room_id FROM jobs WHERE id = ?').get(jobId) as { room_id: string })
      .room_id
  return { ...w, holding }
}
export type WorkWorld = ReturnType<typeof workWorld>
