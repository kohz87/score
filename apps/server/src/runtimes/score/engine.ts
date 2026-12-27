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
import {
  admissible,
  admitTurn,
  NOTHING_SENT,
  planTurn,
  runOfTurn,
  type StartRequest,
  type TurnSources,
} from './admission.ts'
import { finishRun, type RunEnd } from './finish.ts'
import { leadProblem } from './lead-ready.ts'
import { forgetCutLooks } from './looking/rows.ts'
import { createLooks } from './looking/run.ts'
import { Places } from './places.ts'
import { recoverRuns } from './recovery.ts'
import { createSessionCalls } from './session-calls.ts'
import { agentIsStopping, runIsStopping } from './tool-rows.ts'
import { toolSpecs } from './tool-specs.ts'
import {
  turnTools,
  workspaceTexts,
  type EngineTools,
  type ToolRun,
  type WaitHooks,
} from './turn-tools.ts'
import { createTurnStore, type RunRef } from './turn-store.ts'
import type { Place } from './tools/types.ts'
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
  type TurnTools,
} from './types.ts'

export interface ScoreEngineDeps extends TurnSources {
  db: ScoreDb
  ingest: Ingest
  clock: Clock
  runTurn: RunTurn
  provider: ProviderFor
  priceCall: PriceCall
  agents(): Promise<AgentDetail[]>
  /** Why Score holds all agent work, or null. */
  frozen(): string | null
  /** The tools (RT.R3-15). Without them an agent only answers. The gate they are made with is told of `hooks`. */
  tools?: ((this: void, hooks: WaitHooks) => EngineTools) | undefined
  onError(this: void, error: unknown): void
}

/** Without tools there is no place to ask for. */
const NO_PLACE: Place = { sandbox: 'docker', network: false, folder: '' }

/** How long a turn that was told to stop may take to say how its call ended. Then it ends without it. */
const STOP_WAIT_MS = 5000
/** The waits before an end that couldn't be stored is stored again. After that Stop or the next start ends the run. */
const FINISH_RETRY_MS = [100, 1000, 5000]

interface ActiveRun {
  id: string
  abort: AbortController
  /** Tells the loop that the run waits for a person, or no longer does. */
  waiting: ((on: boolean) => void) | null
  /** What the end of its sandboxes came to, once it was told to stop. */
  sandboxes: ReturnType<EngineTools['stopSandboxes']> | null
  /** Set at its end: a command of it isn't known to have ended. */
  unconfirmed: boolean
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

  const tools = deps.tools?.({
    paused(runId) {
      active.get(runId)?.waiting?.(true)
      places.give(runId)
    },
    // Working time goes on from here, not from the moment there is a place.
    async resume(runId, signal) {
      active.get(runId)?.waiting?.(false)
      await places.again(runId, signal)
    },
  })

  const sessions = createSessionCalls({ ...deps, places }, (agentId) => {
    const place = tools?.placeOf(db.sqlite, agentId) ?? NO_PLACE
    const nobody = { agentId, sessionId: '', runId: '', turnId: '', jobId: '', place }
    return {
      workspace: place.folder === '' ? null : { network: place.network },
      tools: tools ? toolSpecs(tools.facts(nobody)).specs : [],
    }
  })

  const looks = createLooks({ ...deps, places }, tools)

  /** Ends what the run left running. An error says nothing about a command, so it isn't known to be gone. */
  const stopSandboxes = async (runId: string): Promise<'stopped' | 'unconfirmed'> => {
    if (!tools) return 'stopped'
    try {
      return await tools.stopSandboxes(runId)
    } catch (error) {
      onError(error)
      return 'unconfirmed'
    }
  }
  /** First nothing new may start, then what runs is ended. */
  const abort = (run: ActiveRun, by: 'stop' | 'close') => {
    run.ended ??= by
    tools?.gate.close(run.id)
    run.abort.abort(new TurnError('interrupted'))
    run.sandboxes ??= stopSandboxes(run.id)
  }

  const toolsOf = async (
    parts: EngineTools,
    run: ActiveRun,
    turn: ToolRun,
    spec: TurnSpec,
    store: ReturnType<typeof createTurnStore>,
  ): Promise<{ spec: TurnSpec; offered: TurnTools }> => {
    const texts = await workspaceTexts(parts, turn, spec.signal, onError)
    const offered = turnTools(parts, { db, onError }, turn, store, (told) => (run.waiting = told))
    const offer: TurnTools['offer'] = (model) => {
      const now = offered.offer(model)
      sessions.sent(turn.agentId, { ...texts, tools: now.specs })
      return now
    }
    return { spec: { ...spec, ...texts }, offered: { offer } }
  }

  /** The turn's own answer; after a stop only for as long as it is worth waiting for. */
  const play = async (
    run: ActiveRun,
    turn: ToolRun,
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
        () =>
          void clock
            .sleep(STOP_WAIT_MS, answered.signal)
            // A command that is being ended still has a result to store.
            .then(() => run.sandboxes)
            .then(give, () => undefined),
        { once: true },
      )
    })
    const played = async () => {
      const own = tools && (await toolsOf(tools, run, turn, spec, store))
      return deps.runTurn(own ? own.spec : spec, {
        ...{ provider: deps.provider, store, clock },
        ...(own ? { tools: own.offered } : {}),
        place: {
          give: () => places.give(run.id),
          again: (signal) => places.again(run.id, signal),
        },
      })
    }
    try {
      return await Promise.race([played(), late])
    } finally {
      answered.abort()
    }
  }

  const endOf = async (
    run: ActiveRun,
    turn: ToolRun,
    spec: TurnSpec,
    store: ReturnType<typeof createTurnStore>,
  ): Promise<RunEnd> => {
    let end: RunEnd
    try {
      end = await play(run, turn, spec, store)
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
        return await finishRun(ingest, runId, end, deps)
      } catch (error) {
        onError(error)
        // A server that is closing waits for this: it doesn't try for long, and the next start ends the run.
        if (wait === null || closed) return
        await clock.sleep(wait, new AbortController().signal)
      }
    }
  }

  const drive = async (
    run: ActiveRun,
    { ref, spec }: { ref: RunRef; spec: TurnSpec },
    turn: ToolRun,
  ): Promise<void> => {
    const store = createTurnStore(deps, ref)
    let end: RunEnd = { status: 'cancelled', code: null, leftOutTurns: 0 }
    try {
      // The message was edited or stopped while its turn was admitted: no reply shows it.
      if (!db.read((sqlite) => isCancelledTurn(sqlite, ref.turnId)))
        end = await endOf(run, turn, spec, store)
      await store.close()
    } catch (error) {
      onError(error)
      end = { ...end, ...(end.status === 'completed' ? { status: 'failed' } : {}) }
    }
    tools?.gate.close(run.id)
    const left = (await run.sandboxes) === 'unconfirmed' || runIsStopping(db.sqlite, run.id)
    if (left && end.status === 'cancelled') end = { ...end, unconfirmed: true }
    run.unconfirmed = left
    // Before the end is stored: the dispatcher looks for a place as soon as the reply is complete.
    places.give(run.id)
    await finish(run.id, end)
    tools?.runEnded?.(run.id)
  }

  const admit = async (req: StartRequest): Promise<{ runId: string }> => {
    const check = () => db.read((sqlite) => admissible(sqlite, req, deps.frozen(), deps))
    const where = check()
    if (agentIsStopping(db.sqlite, req.agentId))
      throw new HttpError(
        429,
        'no_place',
        'The last command of this agent is still being stopped. This turn waits for that.',
        NOTHING_SENT,
      )
    if (req.leadCapability !== undefined && !tools?.leadBegan)
      throw new HttpError(422, 'unsupported_agent', 'This agent has no tools to lead a job with.')
    const runId = `sr_${randomUUID()}`
    if (!places.take(runId))
      throw new HttpError(
        429,
        'no_place',
        'Score’s agents are all busy. This turn waits for a place.',
        NOTHING_SENT,
      )
    const run: ActiveRun = {
      id: runId,
      abort: new AbortController(),
      waiting: null,
      sandboxes: null,
      unconfirmed: false,
      ended: null,
      done: Promise.resolve(),
    }
    try {
      const turn = db.read((sqlite) =>
        planTurn(sqlite, req, where, deps, { runId, signal: run.abort.signal }),
      )
      await ingest.submit({
        source: `score:${req.agentId}`,
        identity: `score:${runId}:admitted`,
        // Asked again: other writes went first.
        apply: ({ sqlite, now }) =>
          admitTurn(sqlite, turn, admissible(sqlite, req, deps.frozen(), deps), now),
      })
      const stored = runOfTurn(db.sqlite, req.turnId)
      if (stored !== runId) {
        places.give(runId)
        if (stored === null) throw new Error('admission stored no run for this turn')
        return { runId: stored }
      }
      active.set(runId, run)
      if (closed) abort(run, 'close')
      const { agentId, sessionId } = turn.ref
      const place = tools?.placeOf(db.sqlite, agentId) ?? NO_PLACE
      const { jobId } = where
      const known = { runId, turnId: req.turnId, agentId, sessionId, jobId, place }
      if (req.leadCapability !== undefined)
        tools?.leadBegan?.({ runId, agentId, capability: req.leadCapability })
      run.done = drive(run, turn, known)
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
    hasPlace: (agentId) =>
      !closed &&
      places.free() > 0 &&
      (agentId === undefined || !agentIsStopping(db.sqlite, agentId)),
    leadProblem: (agentId) => db.read((sqlite) => leadProblem(sqlite, agentId, deps.provider)),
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
      const looking = before === null ? null : looks.stop(runId)
      if (looking) {
        await looking
        return runIsStopping(db.sqlite, runId) ? 'unconfirmed' : 'stopped'
      }
      if (before === null) return 'not_running'
      // Over, but a command of it may still run: nobody is told that it stopped.
      if (runLifecycle.isTerminal(before))
        return runIsStopping(db.sqlite, runId) ? 'unconfirmed' : 'not_running'
      // A run is stored a moment before it is played.
      if (!active.has(runId)) await Promise.allSettled(admitting.values())
      const run = active.get(runId)
      if (run) {
        abort(run, 'stop')
        await run.done
      } else {
        tools?.gate.close(runId)
        const left = (await stopSandboxes(runId)) === 'unconfirmed'
        const end: RunEnd = { status: 'cancelled', code: null, leftOutTurns: 0 }
        await finish(runId, { ...end, ...(left ? { unconfirmed: true } : {}) })
      }
      if (run?.unconfirmed || runIsStopping(db.sqlite, runId)) return 'unconfirmed'
      const after = status()
      if (after !== null && !runLifecycle.isTerminal(after)) return 'unconfirmed'
      return after === 'cancelled' ? 'stopped' : 'not_running'
    },
    // `answered` reads the row by its id and compares the digest there: the delivery itself has none.
    deliverDecision: (req) => Promise.resolve(tools?.gate.answered(req) ?? 'not_pending'),
    answerQuestion: (req) => tools?.answerQuestion?.(req) ?? Promise.resolve('not_pending'),
    look: looks.look,
    rewindSession: sessions.rewindSession,
    compactSession: sessions.compactSession,
    sessionContext: sessions.sessionContext,
    async recover() {
      try {
        await tools?.cleanUp()
      } catch (error) {
        // The rows of what wasn't removed stay open, and keep those agents from working. The others start.
        onError(error)
      }
      await recoverRuns(db, ingest, deps)
      db.tx(forgetCutLooks)
    },
    async close() {
      closed = true
      for (const run of active.values()) abort(run, 'close')
      await Promise.allSettled(admitting.values())
      await Promise.allSettled([
        looks.close(),
        sessions.close(),
        ...[...active.values()].map((run) => run.done),
      ])
      tools?.close?.()
    },
  }
}
