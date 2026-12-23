import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { appsRenewedBy } from '../apps/store.ts'
import type { EnginePort } from '../engines/registry.ts'
import type { DomainEventDraft, Ingest } from '../hub/ingest.ts'
import type { ScoreDb } from '../db/index.ts'
import { redactBounded } from '../redact.ts'
import type { Orchestrator } from './orchestration/executor.ts'
import {
  cannotFire,
  dueFires,
  noteFailed,
  noteStarted,
  recordFire,
  scheduledRun,
} from './recipe-schedules.ts'
import { correctSchedule, schedulesAhead } from './recipe-schedule-clock.ts'
import { dueJobs } from './repeating/due.ts'
import { endedFires, failFire, fireJob, settleFire } from './repeating/fire.ts'
import { correctJob, dueRows, jobsAhead } from './repeating/rows.ts'
import { advanceTarget, postOutput, targets } from './routine-targets.ts'

const never = (): boolean => false

/**
 * Decision 183: what Score does on its own every tick: do its own repeating jobs that are due (RT.R5-3), start the recipe
 * fires that are due (or record the ones it found too late as missed), and post Hermes jobs' new results into their chats.
 */
export function repeatingRunner(deps: {
  orchestrator: Pick<Orchestrator, 'createWorkflowRun'>
  db: ScoreDb
  ingest: Ingest
  port: Pick<EnginePort, 'engines' | 'readRoutineOutputs' | 'executionHold'>
  clock: () => number
  /** Starts the turns a tick reserved; without it they wait for the dispatcher's own next look. */
  dispatch?: () => void
  onError?: (message: string) => void
}): {
  /** `stopped`: asked before each thing it starts. What is under way is finished, and the rest is for the next start. */
  tick: (stopped?: () => boolean) => Promise<void>
  /** Only stores how runs of Score's own jobs ended, which frees their group chats. */
  settle: (stopped?: () => boolean) => Promise<void>
  fire: (
    workflowId: string,
    at: string,
  ) => Promise<{ outcome: 'started' } | { outcome: 'failed'; reason: string }>
} {
  const { orchestrator, db, ingest, port } = deps
  const now = () => new Date(deps.clock()).toISOString()
  const onError = deps.onError ?? ((message: string) => console.error(message))

  /** One write of Score's own jobs. What goes wrong is noted and stops nothing else: false then. */
  async function write(
    what: string,
    apply: (sqlite: DatabaseSync) => DomainEventDraft[],
  ): Promise<boolean> {
    try {
      await ingest.submit({
        source: 'repeating',
        identity: randomUUID(),
        apply: ({ sqlite }) => apply(sqlite),
      })
      return true
    } catch (error) {
      onError(redactBounded(`${what} went wrong: ${String(error)}`, 500))
      return false
    }
  }

  async function settle(stopped = never): Promise<void> {
    for (const fire of db.read(endedFires)) {
      if (stopped()) return
      // An open app that this job renews says at once how it went.
      await write(`Storing how repeating job ${fire.id} ended`, (sqlite) => [
        ...settleFire(sqlite, fire, now()),
        ...appsRenewedBy(sqlite, fire.id),
      ])
    }
  }

  /** Ends first: a job whose last run has ended is free for its next time, and so is its chat. */
  async function ownJobs(stopped: () => boolean): Promise<void> {
    if (db.read((sqlite) => jobsAhead(sqlite, now())).length)
      await write('Correcting the times of repeating jobs', (sqlite) => {
        for (const job of jobsAhead(sqlite, now())) correctJob(sqlite, job, now())
        return []
      })
    await settle(stopped)
    let started = false
    for (const { id, dueAt } of db.read((sqlite) => dueJobs(dueRows(sqlite, now()), now()))) {
      if (stopped()) break
      const ok = await write(`Repeating job ${id}`, (sqlite) => {
        // Read here: a hold may have begun while the job before it was stored.
        const hold = port.executionHold?.() ?? null
        const fired = fireJob(sqlite, id, dueAt, now(), { hold })
        started ||= fired?.outcome === 'started'
        return fired?.drafts ?? []
      })
      if (!ok)
        await write(`Noting that repeating job ${id} failed`, (sqlite) => {
          failFire(sqlite, id, dueAt, 'Something went wrong in Score, so it didn’t start.', now())
          return []
        })
    }
    // A turn that is reserved when Score closes is sent by the next start.
    if (started && !stopped()) deps.dispatch?.()
  }

  /**
   * Starts one run of a recipe's schedule. The fire is claimed first (the schedule moves on and records `started`), so a
   * crash or a second tick never starts it twice; what the run turned out to be is filled in after.
   */
  async function fire(
    workflowId: string,
    at: string,
  ): Promise<{ outcome: 'started' } | { outcome: 'failed'; reason: string }> {
    const refusal = db.tx((sqlite) => {
      const why = port.executionHold?.() ?? cannotFire(sqlite, workflowId)
      recordFire(
        sqlite,
        workflowId,
        why ? { at, outcome: 'failed', reason: why } : { at, outcome: 'started' },
        now(),
      )
      return why
    })
    if (refusal) return { outcome: 'failed', reason: refusal }
    try {
      const body = db.read((sqlite) => scheduledRun(sqlite, workflowId, now()))
      const created = await orchestrator.createWorkflowRun(body, await port.engines.listAgents())
      db.tx((sqlite) => noteStarted(sqlite, workflowId, at, created.run.briefId))
      return { outcome: 'started' }
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'The run couldn’t start.'
      db.tx((sqlite) => noteFailed(sqlite, workflowId, at, reason))
      return { outcome: 'failed', reason }
    }
  }

  async function tick(stopped = never): Promise<void> {
    await ownJobs(stopped).catch((error: unknown) =>
      onError(redactBounded(`Repeating jobs went wrong: ${String(error)}`, 500)),
    )
    if (db.read((sqlite) => schedulesAhead(sqlite, now())).length)
      db.tx((sqlite) => {
        for (const one of schedulesAhead(sqlite, now())) correctSchedule(sqlite, one, now())
      })
    for (const due of db.read((sqlite) => dueFires(sqlite, now()))) {
      if (stopped()) return
      if (due.late)
        db.tx((sqlite) =>
          recordFire(
            sqlite,
            due.workflowId,
            { at: due.at, outcome: 'missed', missed: due.missed },
            now(),
          ),
        )
      else await fire(due.workflowId, due.at)
    }
    for (const target of db.read((sqlite) => targets(sqlite))) {
      if (stopped()) return
      const outputs = await port.readRoutineOutputs(target.routineId, target.since).catch(() => [])
      for (const output of outputs)
        await ingest.submit({
          source: 'routines',
          identity: `routine-output:${target.routineId}:${output.file}`,
          apply: ({ sqlite, now: stamp }) => {
            const drafts = postOutput(sqlite, target, output, stamp)
            // The next look starts here: a backlog longer than one page is worked through in order.
            advanceTarget(sqlite, target.routineId, output.at)
            return drafts
          },
        })
    }
  }

  return { tick, settle, fire }
}
