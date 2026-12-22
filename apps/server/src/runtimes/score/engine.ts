import type { AgentDetail } from '@score/contract'
import { randomUUID } from 'node:crypto'
import type { ScoreDb } from '../../db/index.ts'
import { readRun, runLifecycle } from '../../domain/engine/run-records.ts'
import type { StopOutcome } from '../../domain/engine/stop-outcome.ts'
import { isCancelledTurn } from '../../domain/message-runs.ts'
import { getScoreAgent } from '../../domain/score-agents/store.ts'
import type { ScoreEngine } from '../../engines/registry.ts'
import { HttpError } from '../../errors.ts'
import type { Ingest } from '../../hub/ingest.ts'
import { admissible, admitTurn, planTurn, runOfTurn, type StartRequest } from './admission.ts'
import { finishRun, type RunEnd } from './finish.ts'
import { Places } from './places.ts'
import { recoverRuns } from './recovery.ts'
import { createTurnStore, type RunRef } from './turn-store.ts'
import {
  LIMITS,
  ModelError,
  TurnError,
  type Clock,
  type PriceCall,
  type ProviderFor,
  type RunTurn,
  type TurnEnd,
  type TurnSpec,
} from './types.ts'

export interface ScoreEngineDeps {
  db: ScoreDb
  ingest: Ingest
  clock: Clock
  runTurn: RunTurn
  provider: ProviderFor
  priceCall: PriceCall
  windowOf(this: void, target: { providerId: string; model: string }): number | null
  agents(): Promise<AgentDetail[]>
  /** Why Score holds all agent work, or null. */
  frozen(): string | null
  onError(this: void, error: unknown): void
}

/** How long a turn that was told to stop may take to say how its call ended. Then it ends without it. */
const STOP_WAIT_MS = 5000
/** The waits before an end that couldn't be stored is stored again. After that Stop or the next start ends the run. */
const FINISH_RETRY_MS = [100, 1000, 5000]

interface ActiveRun {
  id: string
  abort: AbortController
  /** Who ended it early, the first one only. */
  ended: 'stop' | 'close' | null
  /** Resolves when the end is stored, or can't be. */
  done: Promise<void>
}

export const createScoreEngine = (deps: ScoreEngineDeps): ScoreEngine => {
  const { db, ingest, clock, onError } = deps
  const places = new Places(LIMITS.places)
  const active = new Map<string, ActiveRun>()
  /** Turns whose admission isn't stored yet: the same turn sent again meanwhile gets the same answer. */
  const admitting = new Map<string, Promise<{ runId: string }>>()
  let closed = false

  const abort = (run: ActiveRun, by: 'stop' | 'close') => {
    run.ended ??= by
    run.abort.abort(new TurnError('interrupted'))
  }

  /** The turn's own answer; after a stop only for as long as it is worth waiting for. */
  const play = async (
    spec: TurnSpec,
    store: ReturnType<typeof createTurnStore>,
  ): Promise<TurnEnd> => {
    const stopped: TurnEnd = { status: 'cancelled', code: null, leftOutTurns: 0 }
    if (spec.signal.aborted) return stopped
    const answered = new AbortController()
    const late = new Promise<TurnEnd>((resolve) => {
      const give = () => resolve(stopped)
      spec.signal.addEventListener(
        'abort',
        () => void clock.sleep(STOP_WAIT_MS, answered.signal).then(give, () => undefined),
        { once: true },
      )
    })
    const turn = async () => deps.runTurn(spec, { provider: deps.provider, store, clock })
    try {
      return await Promise.race([turn(), late])
    } finally {
      answered.abort()
    }
  }

  const endOf = async (
    run: ActiveRun,
    spec: TurnSpec,
    store: ReturnType<typeof createTurnStore>,
  ): Promise<RunEnd> => {
    let end: RunEnd
    try {
      end = await play(spec, store)
    } catch (error) {
      const known = error instanceof ModelError || error instanceof TurnError
      if (!known && !run.ended) onError(error)
      end = { status: 'failed', code: known ? error.code : null, leftOutTurns: 0 }
    }
    // A reply that was complete before the stop reached it stays complete.
    if (end.status === 'completed' || run.ended === null) return end
    return run.ended === 'stop'
      ? { ...end, status: 'cancelled', code: null }
      : { ...end, status: 'interrupted', code: 'interrupted' }
  }

  const finish = async (runId: string, end: RunEnd): Promise<void> => {
    for (const wait of [...FINISH_RETRY_MS, null]) {
      try {
        return await finishRun(ingest, runId, end)
      } catch (error) {
        onError(error)
        // A server that is closing waits for this: it doesn't try for long, and the next start ends the run.
        if (wait === null || closed) return
        await clock.sleep(wait, new AbortController().signal)
      }
    }
  }

  const drive = async (run: ActiveRun, ref: RunRef, spec: TurnSpec): Promise<void> => {
    const store = createTurnStore(deps, ref)
    let end: RunEnd = { status: 'cancelled', code: null, leftOutTurns: 0 }
    try {
      // The message was edited or stopped while its turn was admitted: no reply shows it.
      if (!db.read((sqlite) => isCancelledTurn(sqlite, ref.turnId)))
        end = await endOf(run, spec, store)
      await store.close()
    } catch (error) {
      onError(error)
      end = { ...end, ...(end.status === 'completed' ? { status: 'failed' } : {}) }
    }
    // Before the end is stored: the dispatcher looks for a place as soon as the reply is complete.
    places.give(run.id)
    await finish(run.id, end)
  }

  const admit = async (req: StartRequest): Promise<{ runId: string }> => {
    const check = () => db.read((sqlite) => admissible(sqlite, req, deps.frozen()))
    const where = check()
    const runId = `sr_${randomUUID()}`
    if (!places.take(runId))
      throw new HttpError(
        429,
        'no_place',
        'Score’s agents are all busy. This turn waits for a place.',
      )
    const run: ActiveRun = {
      id: runId,
      abort: new AbortController(),
      ended: null,
      done: Promise.resolve(),
    }
    try {
      const turn = db.read((sqlite) =>
        planTurn(sqlite, req, where, deps.windowOf, { runId, signal: run.abort.signal }),
      )
      await ingest.submit({
        source: `score:${req.agentId}`,
        identity: `score:${runId}:admitted`,
        // Asked again: other writes went first.
        apply: ({ sqlite, now }) =>
          admitTurn(sqlite, turn, admissible(sqlite, req, deps.frozen()), now),
      })
      const stored = runOfTurn(db.sqlite, req.turnId)
      if (stored !== runId) {
        places.give(runId)
        if (stored === null) throw new Error('admission stored no run for this turn')
        return { runId: stored }
      }
      active.set(runId, run)
      if (closed) abort(run, 'close')
      run.done = drive(run, turn.ref, turn.spec)
        .catch(onError)
        .finally(() => active.delete(runId))
      return { runId }
    } catch (error) {
      places.give(runId)
      throw error
    }
  }

  return {
    engine: 'score',
    agents: () => deps.agents(),
    hasPlace: () => !closed && places.free() > 0,
    workspaceOf: (agentId) => getScoreAgent(db.sqlite, agentId)?.workspace ?? null,
    async startRun(req) {
      const known = runOfTurn(db.sqlite, req.turnId)
      if (known !== null) return { runId: known }
      if (closed)
        throw new HttpError(
          503,
          'shutting_down',
          'Score is shutting down. Try again once it has restarted.',
        )
      const earlier = admitting.get(req.turnId)
      if (earlier) return earlier
      const mine = admit(req).finally(() => admitting.delete(req.turnId))
      admitting.set(req.turnId, mine)
      return mine
    },
    async stopRun({ agentId, runId }): Promise<StopOutcome> {
      const status = () => {
        const row = db.sqlite
          .prepare("SELECT 1 FROM runs WHERE id = ? AND profile = ? AND runtime = 'score'")
          .get(runId, agentId)
        return row ? readRun(db.sqlite, runId).status : null
      }
      const before = status()
      if (before === null || runLifecycle.isTerminal(before)) return 'not_running'
      // A run is stored a moment before it is played.
      if (!active.has(runId)) await Promise.allSettled(admitting.values())
      const run = active.get(runId)
      if (run) {
        abort(run, 'stop')
        await run.done
      } else await finish(runId, { status: 'cancelled', code: null, leftOutTurns: 0 })
      const after = status()
      if (after !== null && !runLifecycle.isTerminal(after)) return 'unconfirmed'
      return after === 'cancelled' ? 'stopped' : 'not_running'
    },
    deliverDecision: () => Promise.resolve('not_pending'),
    answerQuestion: () => Promise.resolve('not_pending'),
    rewindSession: () => Promise.resolve({ status: 'skipped', reason: 'no_session' }),
    sessionContext: () => Promise.resolve(null),
    recover: () => recoverRuns(db, ingest),
    async close() {
      closed = true
      for (const run of active.values()) abort(run, 'close')
      await Promise.allSettled(admitting.values())
      await Promise.allSettled([...active.values()].map((run) => run.done))
    },
  }
}
