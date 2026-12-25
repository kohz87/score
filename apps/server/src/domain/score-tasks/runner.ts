import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { setImmediate } from 'node:timers/promises'
import type { ScoreDb } from '../../db/index.ts'
import { capabilitiesOf } from '../../engines/engine-of.ts'
import { HttpError } from '../../errors.ts'
import type { DomainEventDraft, Ingest } from '../../hub/ingest.ts'
import { lifecycleOf } from '../agent-lifecycle.ts'
import { rewindingRooms } from '../room-rewinding.ts'
import { unanswered } from '../main-agent/giver.ts'
import { chainsWithNews, tellGiver } from '../main-agent/tell.ts'
import { directChat } from '../work/direct-chat.ts'
import { canStartQueued, startQueued, takeCall } from '../work/queue.ts'
import { jobToGoOnIn, openingRun, workOpen } from './belongs.ts'
import { REMOVED, settleTask, wasRemoved } from './ending.ts'
import { needTask, nextReady, oldPictures, project, readTaskRow, runningIds, type TaskRow } from './rows.ts' // prettier-ignore
import { lateTasks, takeLate } from './late.ts'
import { askIfOutside, comeDue, dueTasks } from './start.ts'
import { markTask, moveTask } from './store.ts'
import { callOf, isPaused, isWorking } from './task-work.ts'
import { openingOf, refreshWaiting, titleOf, waitsIn } from './waiting.ts'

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

const NO_TASKS = 'This agent can’t take tasks. Give it to another agent.'

/** What only a person can change, in words; the task is blocked with it. */
function lastingProblem(sqlite: DatabaseSync, agentId: string, facts: StartFacts): string | null {
  if (wasRemoved(sqlite, agentId)) return REMOVED
  if (lifecycleOf(sqlite, agentId)?.state === 'needs_attention')
    return 'This agent isn’t set up right. Look at its page first.'
  if (capabilitiesOf(sqlite, agentId)?.tasks !== true) return NO_TASKS
  return facts.mayStart(agentId)
}

/** The task's chat; null: it has none, or it was deleted, and the agent's Direct chat takes its place. */
const chatOf = (sqlite: DatabaseSync, task: TaskRow): string | null =>
  task.room_id && sqlite.prepare('SELECT 1 FROM rooms WHERE id = ?').get(task.room_id)
    ? task.room_id
    : null

interface Step {
  task: TaskRow
  agentId: string
  /** Block it with this. */
  problem: string | null
  /** The chat in whose "Next up" its call waits. */
  waits: string | null
}

/** What there is to do for a ready task; null: nothing yet, and a later wake looks again. Reads only. */
function stepFor(sqlite: DatabaseSync, id: string, facts: StartFacts): Step | null {
  // Starting the oldest call of a chat may have started this one already.
  const task = readTaskRow(sqlite, id)
  if (task?.status !== 'ready' || task.assignee === null) return null
  const agentId = task.assignee
  const problem = lastingProblem(sqlite, agentId, facts)
  if (problem !== null) return { task, agentId, problem, waits: null }
  if (isWorking(sqlite, agentId) || isPaused(sqlite, id, agentId)) return null
  if ((lifecycleOf(sqlite, agentId)?.state ?? 'ready') !== 'ready') return null
  const waits = waitsIn(sqlite, id)
  if (waits !== null)
    return canStartQueued(sqlite, waits) ? { task, agentId, problem, waits } : null
  const chat = chatOf(sqlite, task)
  return chat !== null && rewindingRooms.has(chat) ? null : { task, agentId, problem, waits }
}

/**
 * Starts one ready task, or puts it into its chat's "Next up", where it stays `ready`; one that can't start until somebody
 * does something is `blocked` with the reason. In a transaction of its own.
 */
function startTask(
  sqlite: DatabaseSync,
  id: string,
  now: string,
  facts: StartFacts,
): DomainEventDraft[] {
  const step = stepFor(sqlite, id, facts)
  if (step === null) return []
  const asks = askIfOutside(sqlite, id, now)
  if (asks) return asks.drafts
  const { task, agentId, problem, waits } = step
  const block = (text: string) =>
    moveTask(sqlite, id, 'block', now, { text, need: 'problem' }).drafts
  if (problem !== null) return block(problem)
  const tools = facts.hasTools(agentId)
  const drafts: DomainEventDraft[] = []
  if (waits !== null) {
    drafts.push(...refreshWaiting(sqlite, id, now, tools))
    try {
      drafts.push(...startQueued(sqlite, waits, now).drafts)
    } catch (error) {
      // It stays first in its chat and is tried again.
      if (!(error instanceof HttpError)) throw error
    }
    return drafts
  }
  const roomId = chatOf(sqlite, task) ?? directChat(sqlite, agentId, now, drafts)
  if (rewindingRooms.has(roomId)) return drafts
  const title = titleOf(task)
  try {
    const call = {
      ...{ kind: 'task' as const, startedBy: id, callId: callOf(task), roomId, agentId },
      ...{ title, opening: openingOf(sqlite, task, tools), spendCapUsd: null },
      goesOnIn: jobToGoOnIn(sqlite, task),
      source: {
        ...{ app: 'Tasks', ref: `T-${task.n}`, title, link: null, triggerId: id },
        missing: [],
      },
    }
    drafts.push(...takeCall(sqlite, call, now).drafts)
  } catch (error) {
    // Refused before anything of the call was written.
    if (!(error instanceof HttpError)) throw error
    drafts.push(...block(error.message))
  }
  return drafts
}

/** Changes whenever a turn was reserved. */
const newestTurn = (sqlite: DatabaseSync) =>
  sqlite.prepare('SELECT max(rowid) AS n FROM message_runs').get()?.['n']

/** After so many tasks everything else that waits in the server gets its turn. */
const AT_ONCE = 25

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
  clock?: (() => number) | undefined
}

export function taskRunner(deps: TaskRunnerDeps): TaskRunner {
  const { db, ingest, facts, dispatch, onError, clock = Date.now } = deps
  let flight: Promise<void> | undefined
  let again = false
  let closed = false
  let handled = 0
  const submit = (apply: (sqlite: DatabaseSync, now: string) => DomainEventDraft[]) =>
    ingest.submit({
      source: 'task-actions',
      identity: randomUUID(),
      apply: ({ sqlite, now }) => apply(sqlite, now),
    })

  /** One task after the other, each on its own: one that goes wrong holds up no other. */
  async function each<T>(ids: readonly T[], work: (id: T) => Promise<void>): Promise<void> {
    for (const id of ids) {
      try {
        await work(id)
      } catch (error) {
        onError(error)
      }
      if ((handled += 1) % AT_ONCE === 0) await setImmediate()
    }
  }

  const settle = () =>
    each(db.read(runningIds), async (id) => {
      const quiet = db.read((sqlite) => {
        const task = needTask(sqlite, id)
        return (
          !workOpen(sqlite, task) || (task.run_id === null && openingRun(sqlite, task) !== null)
        )
      })
      if (quiet) await submit((sqlite, now) => settleTask(sqlite, id, now))
    })

  async function start(): Promise<void> {
    const now = facts()
    if (now.hold !== null) return
    // Whose time came: ready from now on, like any other that nothing holds.
    const time = new Date(clock()).toISOString()
    await each(
      db.read((sqlite) => dueTasks(sqlite, time)),
      async (id) => {
        await submit((sqlite, at) => comeDue(sqlite, id, at))
      },
    )
    await each(
      db.read((sqlite) => lateTasks(sqlite, time)),
      async (id) => {
        await submit((sqlite, at) => takeLate(sqlite, id, at))
      },
    )
    const before = db.read(newestTurn)
    // What came of work that agents gave out, before anything new starts.
    await each(db.read(chainsWithNews), async (chain) => {
      await submit((sqlite, at) => tellGiver(sqlite, chain, at))
    })
    // A question its giver didn't answer goes to the person.
    await each(db.read(unanswered), async (id) => {
      await submit((sqlite, at) => markTask(sqlite, id, { asksPerson: true }, at).drafts)
    })
    const seen = new Set<string>()
    const broken = new Set<string>()
    const fresh = () => db.read((sqlite) => nextReady(sqlite, broken)).filter((id) => !seen.has(id))
    // What was blocked, or went wrong, makes way for the next one of its agent and chat.
    for (let ids = fresh(); ids.length && !closed; ids = fresh())
      await each(ids, async (id) => {
        seen.add(id)
        if (closed || db.read((sqlite) => stepFor(sqlite, id, now)) === null) return
        broken.add(id)
        await submit((sqlite, at) => startTask(sqlite, id, at, now))
        broken.delete(id)
      })
    if (db.read(newestTurn) !== before) dispatch()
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
    async recover() {
      await settle()
      await each(db.read(oldPictures), async (id) => {
        await submit((sqlite, now) => [project(sqlite, id, now, true)])
      })
    },
    async close() {
      closed = true
      await flight
    },
  }
}
