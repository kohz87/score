import type { DatabaseSync } from 'node:sqlite'
import type { FastifyInstance } from 'fastify'
import type { ScoreDb } from './db/index.ts'
import { getScoreAgent } from './domain/score-agents/store.ts'
import { isScoreTask } from './domain/ownership.ts'
import { runningTasks } from './domain/score-tasks/rows.ts'
import { FINISH } from './domain/score-tasks/opening.ts'
import { taskRunner, type StartFacts, type TaskRunner } from './domain/score-tasks/runner.ts'
import { actsInProcess } from './engines/engine-of.ts'
import { ownWork, type OwnWork, type OwnWorkDeps } from './engines/own-work.ts'
import type { EnginePort } from './engines/registry.ts'
import { REPEATING_TICK_MS } from './http/repeating.ts'
import type { Ingest } from './hub/ingest.ts'
import { ownRight } from './runtimes/score/tools/own-tools.ts'
import { TurnError, type ProviderFor } from './runtimes/score/types.ts'

// Score's own tasks and repeating jobs in the running server (RT.R5-7): who wakes them, from when on, and until when. The order
// of a start is that of docs/ARCHITECTURE.md, "Tasks and schedules": a turn that a crash left open still counts as running, so
// nothing starts before each of them has been ended.

export interface ScoreWork {
  /** The members of the composite port that Score answers itself. */
  own: OwnWork
  /** Looks for tasks that are ready or have ended. Nothing before `start` and after `close`. */
  wake(this: void): void
  /** After the engines' own recovery and before the app is made: ends what the restart cut off and starts nothing. */
  recover(): Promise<void>
  /** The last step of a start: from here on tasks and repeating jobs start by themselves. */
  start(app: Pick<FastifyInstance, 'dispatchTurns' | 'repeating' | 'looking'>): void
  /** The first step of a shutdown. Resolves when what was being started is stored. */
  close(): Promise<void>
}

export interface ScoreWorkDeps {
  db: ScoreDb
  ingest: Ingest
  /** The composite port without `own`. */
  guarded: EnginePort
  provider: ProviderFor
  /** Reads the jobs of an agent in Hermes, for one that is moved to Score. */
  source: OwnWorkDeps['source']
  onError(this: void, error: unknown): void
  clock?: () => number
  /** Tests drive `app.repeating.tick()` themselves with null. */
  every?: number | null
}

/** Why a turn of the agent can't start until somebody does something; one model of its list that can be asked is enough. */
export function startProblem(
  sqlite: DatabaseSync,
  agentId: string,
  { guarded, provider }: Pick<ScoreWorkDeps, 'guarded' | 'provider'>,
): string | null {
  const off = guarded.engines.offReason(agentId)
  if (off !== null) return off
  const agent = getScoreAgent(sqlite, agentId)
  if (!agent) return null
  let first: string | null = null
  for (const { providerId } of [agent.model, ...agent.fallbacks])
    try {
      // Made and thrown away: making one asks for the key, and nothing is sent.
      provider(providerId)
      return null
    } catch (error) {
      if (!(error instanceof TurnError)) throw error
      first ??=
        error.code === 'provider_removed'
          ? 'This agent’s provider was removed. Choose another on its page.'
          : 'This agent’s provider has no usable key. Add it in Settings, Connections.'
    }
  return first
}

/** A Hermes agent may have the tools over MCP, under a name only its client knows, so it is asked for its answer instead. */
const hasTaskTools = (sqlite: DatabaseSync, agentId: string): boolean =>
  actsInProcess(sqlite, agentId) && ownRight(sqlite, agentId, FINISH) === 'allowed'

export function buildScoreWork(deps: ScoreWorkDeps): ScoreWork {
  const { db, ingest, guarded, onError, clock, every = REPEATING_TICK_MS } = deps
  let app: Parameters<ScoreWork['start']>[0] | undefined
  let closed = false
  let timer: NodeJS.Timeout | undefined
  let looking: Promise<unknown> | undefined

  const facts = (): StartFacts => ({
    // Not `db.read`: the runner asks inside the transaction that starts the task.
    mayStart: (agentId) => startProblem(db.sqlite, agentId, deps),
    hasTools: (agentId) => hasTaskTools(db.sqlite, agentId),
    hold: guarded.executionHold?.() ?? null,
  })
  const runner: TaskRunner = taskRunner({
    ...{ db, ingest, facts, onError, clock },
    dispatch: () => app?.dispatchTurns?.(),
  })
  const awake = () => app !== undefined && !closed
  const wake = () => {
    if (awake()) void runner.wake()
  }

  /** One look at the repeating jobs at a time; whoever comes meanwhile is answered by the next tick. */
  const look = (how: 'tick' | 'settle') => {
    if (!awake() || looking || !app?.repeating) return
    const { repeating, looking: around } = app
    looking = repeating[how](() => closed)
      .catch(onError)
      // The main agent's own hours and its brief are due by the same timer (RT.U5-1).
      .then(() => (how === 'tick' && !closed ? around?.tick() : undefined))
      .catch(onError)
      .finally(() => (looking = undefined))
  }

  // Never returned: every later batch of events would wait for it.
  const stopListening = ingest.onCommitted((events) => {
    if (!awake()) return
    let ended = false
    let changed = false
    let began = false
    for (const { type, data } of events) {
      // The end of a turn, and of a job that a person closed or deleted while nobody worked on it.
      if (type === 'message.completed' || type === 'job.deleted' || type === 'room.deleted')
        ended = true
      else if (type === 'job.upserted') ended ||= data.state === 'closed' || data.state === 'done'
      // Whoever wrote it: a route, an agent's tool, a plan, the end of a pause.
      else if (type === 'task.upserted') changed ||= isScoreTask(data.id)
      else if (type === 'run.updated') began ||= data.status === 'running'
    }
    // A task's link to its run is stored when the run begins.
    began &&= db.read((sqlite) => runningTasks(sqlite).some((task) => task.run_id === null))
    if (ended || changed || began) wake()
    if (ended) look('settle')
  })

  return {
    own: ownWork({
      ...{ db, ingest, guarded, source: deps.source, engineOf: guarded.engines.engineOf },
      ...(clock ? { clock } : {}),
      // A changed task wakes them by its event; "Run now" reserved a turn, which only has to be sent.
      wake: () => {
        if (awake()) app?.dispatchTurns?.()
      },
    }),
    wake,
    recover: () => runner.recover(),
    start(made) {
      if (closed || app) return
      app = made
      if (every !== null) {
        timer = setInterval(() => {
          look('tick')
          wake()
        }, every)
        timer.unref()
      }
      made.dispatchTurns?.()
      wake()
      // Now and not in half a minute: what was missed is noted, and what is due runs on time.
      if (every !== null) look('tick')
    },
    async close() {
      closed = true
      clearInterval(timer)
      stopListening()
      await Promise.all([runner.close(), looking])
    },
  }
}
