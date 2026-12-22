import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import type { ScoreDb } from '../../db/index.ts'
import { capabilitiesOf } from '../../engines/engine-of.ts'
import { HttpError } from '../../errors.ts'
import type { DomainEventDraft, Ingest } from '../../hub/ingest.ts'
import { lifecycleOf } from '../agent-lifecycle.ts'
import { rewindingRooms } from '../room-rewinding.ts'
import { freeRoomName, insertRoom, roomChanged } from '../rooms.ts'
import { startQueued, takeCall } from '../work/queue.ts'
import { openingRun, workOpen } from './belongs.ts'
import { REMOVED, settleTask, wasRemoved } from './ending.ts'
import { openingText } from './opening.ts'
import { parentsOf, readTaskRow, readyTasks, runningTasks, type TaskRow } from './rows.ts'
import { moveTask } from './store.ts'
import { callOf, isPaused } from './task-work.ts'

// From ready to a turn in a chat (RT.R5-5). It keeps nothing in memory: what may start and what has ended is read from the
// tables each time, so a wake too many does nothing, and one that was lost is made up for by the next.

export interface StartFacts {
  /** Why the agent can't start until somebody does something (its engine is off, it has no key); null: it can. */
  mayStart(this: void, agentId: string): string | null
  /** The agent has `tasks.finish` and `tasks.block` in its turns. */
  hasTools(this: void, agentId: string): boolean
  /** The sentence of `executionHold()`; nothing starts while Score holds all agent work. */
  hold: string | null
}

const TITLE_CHARS = 200
const NO_TASKS = 'This agent can’t take tasks. Give it to another agent.'

/** What only a person can change, in words; the task is blocked with it. */
function lastingProblem(sqlite: DatabaseSync, agentId: string, facts: StartFacts): string | null {
  if (wasRemoved(sqlite, agentId)) return REMOVED
  if (lifecycleOf(sqlite, agentId)?.state === 'needs_attention')
    return 'This agent isn’t set up right. Look at its page first.'
  if (capabilitiesOf(sqlite, agentId)?.tasks !== true) return NO_TASKS
  return facts.mayStart(agentId)
}

const NameSchema = z.object({ name: z.string() })
const RoomSchema = z.object({ id: z.string() })

/** The task's chat; without one, or when it was deleted, the agent's Direct chat, made on first use. */
function roomFor(sqlite: DatabaseSync, task: TaskRow, agentId: string, now: string) {
  if (task.room_id && sqlite.prepare('SELECT 1 FROM rooms WHERE id = ?').get(task.room_id))
    return { id: task.room_id, drafts: [] as DomainEventDraft[] }
  const own = sqlite
    .prepare("SELECT id FROM rooms WHERE kind = 'direct' AND lead_agent_id = ?")
    .get(agentId)
  if (own) return { id: RoomSchema.parse(own).id, drafts: [] as DomainEventDraft[] }
  const { name } = NameSchema.parse(
    sqlite
      .prepare(
        `SELECT coalesce((SELECT display_name FROM agent_lifecycle WHERE agent_id = ?1),
                         (SELECT name FROM agent_profiles WHERE id = ?1),
                         (SELECT json_extract(detail, '$.name') FROM agents_proj WHERE id = ?1), ?1) AS name`,
      )
      .get(agentId),
  )
  const id = randomUUID()
  insertRoom(
    sqlite,
    {
      ...{ id, name: freeRoomName(sqlite, name), kind: 'direct' },
      ...{ leadAgentId: agentId, members: [agentId] },
    },
    now,
  )
  return { id, drafts: roomChanged(sqlite, id, now) }
}

const openingOf = (sqlite: DatabaseSync, task: TaskRow, tools: boolean): string =>
  openingText({
    ...{ key: `T-${task.n}`, title: task.title, body: task.body, tools },
    before: parentsOf(sqlite, task.id).map(({ id, n }) => {
      const { title, note } = readTaskRow(sqlite, id)!
      return { key: `T-${n}`, title, note }
    }),
  })

const WaitingSchema = z.object({ task: z.string(), room: z.string() })
const waitingCalls = (sqlite: DatabaseSync) =>
  new Map(
    sqlite
      .prepare(
        "SELECT trigger_id AS task, room_id AS room FROM room_queue WHERE trigger_id GLOB 'st_*'",
      )
      .all()
      .map((row) => {
        const { task, room } = WaitingSchema.parse(row)
        return [task, room] as const
      }),
  )

/**
 * Starts what may start, oldest first, one task per agent. A task whose chat is busy waits in "Next up" and stays `ready`;
 * one that can't start until somebody does something is `blocked` with the reason. In one transaction of the caller, who
 * starts the dispatcher after the commit when `started` isn't empty.
 */
export function startReady(
  sqlite: DatabaseSync,
  now: string,
  facts: StartFacts,
): { drafts: DomainEventDraft[]; started: string[] } {
  if (facts.hold !== null) return { drafts: [], started: [] }
  const drafts: DomainEventDraft[] = []
  const ready = readyTasks(sqlite).map((task) => task.id)
  const waiting = waitingCalls(sqlite)
  const problems = new Map<string, string | null>()
  const problemOf = (agentId: string) => {
    if (!problems.has(agentId)) problems.set(agentId, lastingProblem(sqlite, agentId, facts))
    return problems.get(agentId)!
  }
  const workers = () => new Set(runningTasks(sqlite).map((task) => task.assignee))
  let busy = workers()
  const block = (id: string, text: string) =>
    drafts.push(...moveTask(sqlite, id, 'block', now, { text }).drafts)

  for (const id of ready) {
    // Starting the oldest call of a chat may have started this one already.
    const task = readTaskRow(sqlite, id)
    if (task?.status !== 'ready' || task.assignee === null) continue
    const agentId = task.assignee
    const problem = problemOf(agentId)
    if (problem !== null) {
      block(id, problem)
      continue
    }
    const title = task.title.slice(0, TITLE_CHARS)
    const waits = waiting.get(id)
    if (waits !== undefined) {
      // Edited, or given to another agent, while it waited: it starts as it is now.
      const opening = openingOf(sqlite, task, facts.hasTools(agentId))
      sqlite
        .prepare(
          'UPDATE room_queue SET title = ?1, opening = ?2 WHERE trigger_id = ?3 AND (title != ?1 OR opening != ?2)',
        )
        .run(title, opening, id)
    }
    if (busy.has(agentId) || isPaused(sqlite, id, agentId)) continue
    if ((lifecycleOf(sqlite, agentId)?.state ?? 'ready') !== 'ready') continue
    const before = drafts.length
    try {
      if (waits !== undefined) drafts.push(...startQueued(sqlite, waits, now).drafts)
      else {
        const room = roomFor(sqlite, task, agentId, now)
        drafts.push(...room.drafts)
        if (rewindingRooms.has(room.id)) continue
        const taken = takeCall(
          sqlite,
          {
            ...{ kind: 'task', startedBy: id, callId: callOf(task), roomId: room.id, agentId },
            ...{ title, opening: openingOf(sqlite, task, facts.hasTools(agentId)) },
            source: {
              ...{ app: 'Tasks', ref: `T-${task.n}`, title, link: null, triggerId: id },
              missing: [],
            },
            spendCapUsd: null,
          },
          now,
        )
        drafts.push(...taken.drafts)
      }
    } catch (error) {
      if (!(error instanceof HttpError)) throw error
      // Refused before anything was written. A waiting call stays first in its chat and is tried again.
      if (waits === undefined) block(id, error.message)
    }
    if (drafts.length > before) busy = workers()
  }
  const started = ready.filter((id) => readTaskRow(sqlite, id)?.status === 'running')
  return { drafts, started }
}

export interface TaskRunner {
  /** Ends what is quiet and starts what is ready. Whoever asks while one runs gets another pass after it. */
  wake(): Promise<void>
  /** After the engines' own recovery and before any wake: ends what the restart cut off, and starts nothing. */
  recover(): Promise<void>
  /** Nothing starts any more; resolves when the pass that runs is over. */
  close(): Promise<void>
}

export interface TaskRunnerDeps {
  db: ScoreDb
  ingest: Pick<Ingest, 'submit'>
  /** Read anew for each pass. */
  facts(this: void): StartFacts
  /** Starts the turns that were reserved. */
  dispatch(this: void): void
  onError(this: void, error: unknown): void
}

export function taskRunner({ db, ingest, facts, dispatch, onError }: TaskRunnerDeps): TaskRunner {
  let flight: Promise<void> | undefined
  let again = false
  let closed = false
  const submit = (apply: (sqlite: DatabaseSync, now: string) => DomainEventDraft[]) =>
    ingest.submit({
      source: 'task-actions',
      identity: randomUUID(),
      apply: ({ sqlite, now }) => apply(sqlite, now),
    })

  async function settle(): Promise<void> {
    const quiet = db.read((sqlite) =>
      runningTasks(sqlite).filter(
        (task) =>
          !workOpen(sqlite, task) || (task.run_id === null && openingRun(sqlite, task) !== null),
      ),
    )
    for (const { id } of quiet)
      try {
        await submit((sqlite, now) => settleTask(sqlite, id, now))
      } catch (error) {
        // One task that can't be ended holds up no other.
        onError(error)
      }
  }
  async function start(): Promise<void> {
    const now = facts()
    if (now.hold !== null || !db.read((sqlite) => readyTasks(sqlite).length)) return
    let started: string[] = []
    await submit((sqlite, at) => {
      const made = startReady(sqlite, at, now)
      started = made.started
      return made.drafts
    })
    if (started.length) dispatch()
  }
  async function passes(): Promise<void> {
    try {
      while (again && !closed) {
        again = false
        await settle()
        if (!closed) await start()
      }
    } catch (error) {
      onError(error)
    } finally {
      // In the same step as the last look, so that a wake after it starts a pass of its own.
      flight = undefined
    }
  }
  return {
    wake() {
      if (closed) return Promise.resolve()
      again = true
      flight ??= Promise.resolve().then(passes)
      return flight
    },
    recover: settle,
    async close() {
      closed = true
      await flight
    },
  }
}
