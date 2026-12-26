import { createHash, randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import {
  ENGINE_CAPABILITIES,
  RoutineSummarySchema,
  TaskSummarySchema,
  type Engine,
  type RepeatingJob,
  type TaskColumn,
} from '@score/contract'
import { z } from 'zod'
import { appsRenewedBy } from '../apps/store.ts'
import type { ScoreDb } from '../db/index.ts'
import { assertAgentAdmits } from '../domain/agent-lifecycle.ts'
import { copyJobByHand } from '../domain/hermes-copy/copy-by-hand.ts'
import { hiddenHermesWork, listedJobId } from '../domain/hermes-copy/copy-notes.ts'
import type { HermesSource } from '../domain/hermes-copy/types.ts'
import { isScoreTask } from '../domain/ownership.ts'
import { fireJob } from '../domain/repeating/fire.ts'
import { readRow } from '../domain/repeating/rows.ts'
import {
  createRepeating,
  getJob,
  jobsOf,
  moveJob,
  patchRepeating,
  removeRepeating,
} from '../domain/repeating/store.ts'
import { DIRECT_ONLY, joinsRooms } from '../domain/room-agents.ts'
import { assertStillIn, taskAction } from '../domain/score-tasks/actions.ts'
import { startsAlone } from '../domain/score-tasks/chain.ts'
import { getTask, listTasks, readTaskRow } from '../domain/score-tasks/rows.ts'
import { stopTask } from '../domain/score-tasks/stop.ts'
import { createTask, patchTask } from '../domain/score-tasks/store.ts'
import { forgetWaiting, refreshWaiting } from '../domain/score-tasks/waiting.ts'
import { asOne, noteTyped } from '../domain/telling/typed.ts'
import { HttpError } from '../errors.ts'
import { hermesTaskAction, type HermesPort } from '../hermes/index.ts'
import type { DomainEventDraft, Ingest } from '../hub/ingest.ts'
import { capabilitiesOf, isRemovedAgent, runtimeOfAgent } from './engine-of.ts'
import { engineLabel } from './labels.ts'
import { assertStartsUnwatched } from './unwatched.ts'
import type { EnginePort } from './port.ts'

// The way in to Score's own tasks and repeating jobs (RT.R5-6). Everything that makes or changes one calls the port; the
// composite answers these members here, so the callers didn't change. An id says whose it is: `st_…` and `rj_…` are Score's,
// any other is Hermes'. New ones are always Score's. Hermes is asked only about what is its own, through the guard.

export type OwnWork = Pick<
  HermesPort,
  | 'listTasks'
  | 'getTask'
  | 'createTask'
  | 'patchTask'
  | 'taskAction'
  | 'listRoutines'
  | 'createRoutine'
  | 'patchRoutine'
  | 'deleteRoutine'
  | 'runRoutine'
  | 'moveRoutine'
  | 'pinFollowingRoutines'
>

export interface OwnWorkDeps {
  db: ScoreDb
  ingest: Pick<Ingest, 'submit'>
  /** The guarded port. Without the members that make something in Hermes: nothing here may call them. */
  guarded: Omit<HermesPort, 'createTask' | 'createRoutine' | 'moveRoutine'> &
    Pick<EnginePort, 'engines'>
  /** Everything a Hermes job has, for its copy. */
  source: Pick<HermesSource, 'jobs'>
  engineOf(this: void, agentId: string): Engine | null
  /** After each write: starts the tasks that are ready and the turns that were reserved. */
  wake(this: void): void
  clock?: () => number
}

/** Hermes' own ids of jobs are `<agent>:<job>`, and an agent may be called `rj_something`. */
export const isScoreJob = (id: string): boolean => id.startsWith('rj_') && !id.includes(':')
export const ownerOfRoutine = (id: string): string => id.split(':', 1)[0]!

/** Whose job it is; null for one of Score's that doesn't exist (any more). */
export const ownerOfJob = (sqlite: DatabaseSync, id: string): string | null =>
  isScoreJob(id) ? (getJob(sqlite, id)?.agentId ?? null) : ownerOfRoutine(id)

export const engineCan = (engine: Engine | null, what: 'tasks' | 'schedules'): boolean =>
  engine !== null && ENGINE_CAPABILITIES[engine][what]

/** Why an agent whose engine has no tasks can't be given one. */
export const noTasks = (
  agentId: string,
  facts: { engineName(agentId: string): string; joinsRooms(agentId: string): boolean },
): HttpError =>
  new HttpError(
    422,
    'unsupported',
    facts.joinsRooms(agentId)
      ? `${facts.engineName(agentId)} agents can’t take tasks in this version of Score.`
      : DIRECT_ONLY([agentId], 'take tasks'),
  )

/** Throws when the agent can't be given a task Score keeps. */
export function assertTakesTasks(sqlite: DatabaseSync, agentId: string): void {
  if (isRemovedAgent(sqlite, agentId))
    throw new HttpError(409, 'conflict', 'This agent was removed, so it can’t take new work.')
  assertAgentAdmits(sqlite, agentId)
  if (!capabilitiesOf(sqlite, agentId)?.tasks)
    throw noTasks(agentId, {
      engineName: (id) => engineLabel(runtimeOfAgent(sqlite, id)),
      joinsRooms: (id) => joinsRooms(sqlite, id),
    })
}

/**
 * Hermes' part of a list couldn't be read. It is the error the caller would have got from Hermes, so whoever doesn't know
 * it never shows half a list as a whole one; `bothParts` takes Score's part out of it.
 */
export class HermesPartMissing<T> extends HttpError {
  constructor(
    readonly own: readonly T[],
    cause: unknown,
  ) {
    const known = cause instanceof HttpError ? cause : null
    super(
      known?.status ?? 502,
      known?.code ?? 'hermes_unavailable',
      known?.message ?? 'Couldn’t read this from Hermes.',
      known?.details,
    )
    this.cause = cause
  }
}

/** A list with what could be read of it, and whether Hermes' part is missing. Any other error stays one. */
export async function bothParts<T>(
  read: Promise<T[]>,
): Promise<{ items: T[]; unreadable: boolean }> {
  try {
    return { items: await read, unreadable: false }
  } catch (error) {
    if (!(error instanceof HermesPartMissing)) throw error
    return { items: [...(error.own as T[])], unreadable: true }
  }
}

/** Hermes gives up on most reads itself; this holds for one that never answers. */
export const BOARD_READ_MS = 10_000

async function inTime<T>(read: () => Promise<T>): Promise<T> {
  const late = Promise.withResolvers<never>()
  const timer = setTimeout(
    () => late.reject(new HttpError(502, 'hermes_unavailable', 'Hermes didn’t answer in time.')),
    BOARD_READ_MS,
  )
  try {
    return await Promise.race([read(), late.promise])
  } finally {
    clearTimeout(timer)
  }
}

const NOT_WHOLE = 'Score can’t read this job’s whole text. Write it again here.'
const noTask = () => new HttpError(404, 'not_found', 'Couldn’t find that task.')
const noJob = () => new HttpError(404, 'not_found', 'Couldn’t find that repeating job.')
const noReviewer = () =>
  new HttpError(501, 'not_implemented', 'A reviewer is named when review is asked for.')

/** A step of a plan that is being started. A key that only looks like one is a person's. */
function isPlanStep(sqlite: DatabaseSync, key: string): boolean {
  const messageId = /^plan:(.+):\d+$/.exec(key)?.[1]
  return (
    messageId !== undefined &&
    sqlite.prepare('SELECT 1 FROM plan_start_runs WHERE message_id = ?').get(messageId) !==
      undefined
  )
}

const IntentSchema = z.object({ digest: z.string(), result: z.string() })

/** The same request sent again gives the job it made; `name` holds its key. */
function jobOnce(
  sqlite: DatabaseSync,
  name: string,
  request: unknown,
  now: string,
  make: () => RepeatingJob,
): RepeatingJob {
  const digest = createHash('sha256').update(JSON.stringify(request)).digest('hex')
  const row = sqlite
    .prepare(
      `SELECT json_extract(payload, '$.requestHash') AS digest, result FROM command_intents WHERE id = ?`,
    )
    .get(name)
  if (row !== undefined) {
    const known = IntentSchema.parse(row)
    if (known.digest !== digest)
      throw new HttpError(
        409,
        'idempotency_conflict',
        'That request was already used for a different repeating job.',
      )
    const job = getJob(sqlite, known.result)
    if (job) return job
    throw new HttpError(409, 'conflict', 'The job made by that request was removed since.')
  }
  const job = make()
  sqlite
    .prepare(
      `INSERT INTO command_intents (id, kind, idempotency_key, payload, state, attempts, result, created_at, updated_at)
       VALUES (?1, 'score-job-create', ?1, ?2, 'accepted', 1, ?3, ?4, ?4)`,
    )
    .run(name, JSON.stringify({ requestHash: digest }), job.id, now)
  return job
}

export function ownWork(deps: OwnWorkDeps): OwnWork {
  const { db, ingest, guarded, source, engineOf, wake, clock = Date.now } = deps
  const at = () => new Date(clock()).toISOString()

  /** One write of Score's, in one transaction. */
  async function write<T>(
    apply: (sqlite: DatabaseSync, now: string) => { value: T; drafts?: DomainEventDraft[] },
  ): Promise<T> {
    const made: T[] = []
    await ingest.submit({
      source: 'own-work',
      identity: randomUUID(),
      apply({ sqlite, now }) {
        const { value, drafts = [] } = apply(sqlite, now)
        made.push(value)
        return drafts
      },
    })
    wake()
    return made[0]!
  }

  /** Stored before an engine hears of it, so a turn that ends meanwhile hands nothing on. The task moves when all has ended. */
  async function stop(id: string, from?: TaskColumn, also?: (sqlite: DatabaseSync) => void) {
    const running = await write((sqlite, now) => {
      also?.(sqlite)
      assertStillIn(sqlite, id, from, now)
      const stopped = stopTask(sqlite, id, now)
      return { value: stopped.running, drafts: stopped.drafts }
    })
    const answers = await Promise.allSettled(
      running.map(async (run) => guarded.engines.engineOfRun(run.runId, run.agentId).stopRun(run)),
    )
    const failed = answers.find((answer) => answer.status === 'rejected')
    if (failed) throw failed.reason
    return { hermesStatus: db.read((sqlite) => readTaskRow(sqlite, id)?.status) ?? 'archived' }
  }

  /** Hermes' list, checked. It may hold copies of Score's rows, which are left out. */
  async function ofHermes<T extends { id: string }>(
    read: () => Promise<T[]>,
    schema: z.ZodType<T>,
    isOwn: (id: string) => boolean,
  ): Promise<T[]> {
    return z
      .array(schema)
      .parse(await inTime(read))
      .filter(({ id }) => !isOwn(id))
  }
  async function joined<T extends { id: string }>(
    own: () => T[],
    theirs: Promise<T[]>,
  ): Promise<T[]> {
    const read = await theirs.then(
      (items) => ({ items }),
      (error: unknown) => ({ error }),
    )
    // Read after Hermes answered, so Score's part is never older than the answer.
    if ('error' in read) throw new HermesPartMissing(own(), read.error)
    // An original whose copy stands in Score by now (RT.R7).
    const { jobs, tasks } = db.read(hiddenHermesWork)
    return [...own(), ...read.items.filter(({ id }) => !jobs.has(id) && !tasks.has(id))]
  }
  const hermesJobs = (agentId: string) =>
    ofHermes(() => guarded.listRoutines(agentId), RoutineSummarySchema, isScoreJob)

  /** A Hermes job made again as one of Score's, turned off. The old one stays as it is: a person turns one off, one on. */
  async function copyJob(id: string, agentId: string, accepts: string | undefined) {
    const owner = ownerOfRoutine(id)
    const old = (await hermesJobs(owner)).find((one) => one.id === id)
    if (!old) throw noJob()
    if (owner === agentId) return { job: old, leftBehind: null }
    if (old.descriptionComplete === false) throw new HttpError(409, 'conflict', NOT_WHOLE)
    // The list doesn't say what else the job has: a script, tools, skills, a number of runs.
    const whole = (await inTime(() => source.jobs(owner))).find(
      (one) => listedJobId(owner, one.id) === id,
    )
    if (!whole) throw noJob()
    const job = await write((sqlite, now) => ({
      value: copyJobByHand(sqlite, { owner, job: whole, agentId, accepts }, now),
    }))
    return { job, leftBehind: id }
  }

  return {
    async listTasks(filter = {}) {
      const own = () => db.read((sqlite) => listTasks(sqlite, filter, at()))
      if (filter.agent !== undefined && engineOf(filter.agent) !== 'hermes') return own()
      const theirs = ofHermes(() => guarded.listTasks(filter), TaskSummarySchema, isScoreTask)
      return joined(own, theirs)
    },
    async getTask(id) {
      if (!isScoreTask(id)) return guarded.getTask(id)
      const task = db.read((sqlite) => getTask(sqlite, id, at()))
      if (!task) throw noTask()
      return task
    },
    async createTask({ reviewer, when, ...req }, key, typed, also) {
      if (reviewer !== undefined) throw noReviewer()
      return write((sqlite, now) => {
        also?.(sqlite)
        if (req.assignee !== undefined) assertTakesTasks(sqlite, req.assignee)
        // Pressing Start plan starts its steps; any other new task waits for its own Start.
        const plan = isPlanStep(sqlite, key)
        const origin = plan ? 'plan' : 'person'
        const made = createTask(
          sqlite,
          {
            ...{ ...req, createdBy: 'you', origin, wanted: plan || when?.kind === 'wait', key },
            ...(when?.kind === 'wait' ? { when } : {}),
          },
          now,
        )
        assertStartsUnwatched(sqlite, made.task.id)
        // The same request again makes nothing.
        const { id, title, body } = made.task
        if (typed && made.drafts.length > 0)
          noteTyped(sqlite, { kind: 'task', id }, asOne(title, body ?? ''), typed, now)
        return { value: made.task, drafts: made.drafts }
      })
    },
    async patchTask(id, req, typed, also) {
      if (!isScoreTask(id)) {
        if (also) throw noTask() // Hermes' tasks can't look at it, here and below.
        const { assignee } = req
        if (assignee && engineOf(assignee) !== 'hermes' && engineCan(engineOf(assignee), 'tasks'))
          throw new HttpError(
            422,
            'unsupported',
            'This task is kept by Hermes, so only a Hermes agent can do it. Make a new task for this agent.',
          )
        const { when, check, ...theirs } = req
        delete theirs.seen
        if (when !== undefined)
          throw new HttpError(409, 'conflict', 'Hermes keeps this task, so Score can’t start it at a set time or after others.') // prettier-ignore
        if (check !== undefined)
          throw new HttpError(409, 'conflict', 'Hermes keeps this task, and its board can’t do that.') // prettier-ignore
        return guarded.patchTask(id, theirs)
      }
      const { reviewer, ...change } = req
      if (reviewer !== undefined) throw noReviewer()
      return write((sqlite, now) => {
        also?.(sqlite)
        if (change.assignee !== undefined) assertTakesTasks(sqlite, change.assignee)
        const before = readTaskRow(sqlite, id)
        const was = startsAlone(sqlite, id)
        const { task, drafts } = patchTask(sqlite, id, change, now)
        if (typed && before)
          noteTyped(sqlite, { kind: 'task', id }, asOne(task.title, task.body ?? ''), { ...typed, given: asOne(before.title, before.body) }, now) // prettier-ignore
        // Only a new choice is asked about: what stands stays editable when the right was taken back since.
        if (change.when !== undefined || change.assignee !== undefined)
          assertStartsUnwatched(sqlite, id, was)
        drafts.push(
          ...(task.assignee === before?.assignee ? refreshWaiting : forgetWaiting)(sqlite, id, now),
        )
        return { value: task, drafts }
      })
    },
    async taskAction(req, typed, also) {
      const { taskId, action, from, text } = req
      if (!isScoreTask(taskId) && also) throw noTask()
      if (!isScoreTask(taskId))
        return guarded.taskAction({ ...req, action: hermesTaskAction(action) })
      if (action === 'stop') return stop(taskId, from, also)
      return write((sqlite, now) => {
        also?.(sqlite)
        const { answer, drafts } = taskAction(sqlite, { ...req, action }, now)
        if (typed && action === 'request_changes' && text !== undefined)
          noteTyped(sqlite, { kind: 'change', id: taskId }, text, typed, now)
        return { value: { hermesStatus: answer.hermesStatus }, drafts }
      })
    },

    async listRoutines(agentId) {
      const own = () => db.read((sqlite) => jobsOf(sqlite, agentId))
      return engineOf(agentId) === 'hermes' ? joined(own, hermesJobs(agentId)) : own()
    },
    async createRoutine(agentId, req, key, typed) {
      return write((sqlite, now) => {
        assertAgentAdmits(sqlite, agentId)
        const make = () => {
          const job = createRepeating(sqlite, agentId, req, now)
          if (typed)
            noteTyped(sqlite, { kind: 'job', id: job.id }, asOne(req.title, req.prompt), typed, now)
          return job
        }
        return { value: jobOnce(sqlite, `score-job-create:${agentId}:${key}`, req, now, make) }
      })
    },
    async patchRoutine(id, req, typed) {
      if (!isScoreJob(id)) return guarded.patchRoutine(id, req)
      return write((sqlite, now) => {
        const drafts: DomainEventDraft[] = []
        const before = readRow(sqlite, id)
        const job = patchRepeating(sqlite, id, req, now, drafts)
        const after = readRow(sqlite, id)
        // A form sends all of it; only what became another text is the person's.
        if (typed && before && after)
          noteTyped(sqlite, { kind: 'job', id }, asOne(after.title, after.prompt), { ...typed, given: asOne(before.title, before.prompt) }, now) // prettier-ignore
        return { value: job, drafts }
      })
    },
    async deleteRoutine(id) {
      if (!isScoreJob(id)) return guarded.deleteRoutine(id)
      await write((sqlite, now) => ({
        value: removeRepeating(sqlite, id, now),
        // Nothing renews such an app any more, and its page says so.
        drafts: appsRenewedBy(sqlite, id),
      }))
    },
    async runRoutine(id) {
      if (!isScoreJob(id)) return guarded.runRoutine(id)
      const hold = guarded.executionHold?.() ?? null
      if (hold !== null) throw new HttpError(423, 'execution_frozen', hold, { notice: hold })
      const { outcome, reason } = await write((sqlite, now) => {
        const fired = fireJob(sqlite, id, now, now, { byHand: true, pressed: true })
        if (!fired) throw noJob()
        return { value: fired, drafts: fired.drafts }
      })
      // It is on record as a run that didn't happen; whoever pressed the button is told why.
      if (outcome === 'skipped' || outcome === 'failed')
        throw new HttpError(409, 'conflict', reason ?? 'The job couldn’t start.')
    },
    // Without its key: the note of the copy finds it when the request comes again.
    async moveRoutine(id, agentId, _key, accepts) {
      if (!isScoreJob(id)) return copyJob(id, agentId, accepts)
      const job = await write((sqlite, now) => ({ value: moveJob(sqlite, id, agentId, now) }))
      return { job, leftBehind: null }
    },
    // Score's own jobs follow the agent's model anyway.
    pinFollowingRoutines: async (agentId) =>
      engineOf(agentId) === 'hermes' ? guarded.pinFollowingRoutines(agentId) : [],
  }
}
