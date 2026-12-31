import type { AgentDetail, AgentSummary, Engine, SessionContextReading } from '@score/contract'
import type { ScoreDb } from '../db/index.ts'
import type { ScreenPort } from '../desks/screen-port.ts'
import { leftInHermes } from '../domain/agent-lifecycle.ts'
import { joinsRooms } from '../domain/room-agents.ts'
import type { StopOutcome } from '../domain/engine/stop-outcome.ts'
import { HttpError } from '../errors.ts'
import type { HermesPort } from '../hermes/index.ts'
import type { CodingRuntime } from '../runtimes/coding/service.ts'
import type { Looks } from '../runtimes/score/looking/run.ts'
import { getCodingAgent } from '../runtimes/coding/store.ts'
import { absentEngine } from './absent-engine.ts'
import { codingEngine } from './coding-engine.ts'
import {
  engineOf,
  engineOfRuntime,
  hasLeftCoding,
  isCodingRuntime,
  isLeftInHermes,
  isRemovedProfile,
  runtimeOfAgent,
} from './engine-of.ts'
import { guardHermes } from './guard.ts'
import { hermesEngine } from './hermes-engine.ts'
import { engineLabel, engineOffSentence } from './labels.ts'
import { screensByEngine } from './own-screens.ts'
import type { OwnWork } from './own-work.ts'
import type { EnginePort } from './port.ts'

export type { EnginePort } from './port.ts'

/** The turn-shaped calls every engine answers (RT-runtime.md 2.2). Everything else is Hermes's, behind the guard. */
export interface AgentEngine {
  readonly engine: Engine
  agents(): Promise<AgentDetail[]>
  startRun(req: Parameters<HermesPort['startRun']>[0]): Promise<{ runId: string }>
  /** Hermes answers nothing when it took the Stop. */
  stopRun(req: { agentId: string; runId: string }): Promise<StopOutcome | void>
  deliverDecision(
    req: Parameters<HermesPort['deliverDecision']>[0],
  ): ReturnType<HermesPort['deliverDecision']>
  answerQuestion(
    req: Parameters<HermesPort['answerQuestion']>[0],
  ): ReturnType<HermesPort['answerQuestion']>
  rewindSession(
    req: Parameters<HermesPort['rewindSession']>[0],
  ): ReturnType<HermesPort['rewindSession']>
  /** Why the agent can't lead a job now, as a sentence, or null. Absent where the executor's own checks say it all. */
  leadProblem?(agentId: string): string | null
  /** Absent where the engine can't compact. */
  readonly compactSession?: HermesPort['compactSession']
  sessionContext(req: { agentId: string; sessionId: string }): Promise<SizeReading | null>
}

/** `used` null: how much the session may hold is known, but not how much it does. */
export type SizeReading = Omit<SessionContextReading, 'used'> & { used: number | null }

/** Score's own runtime (RT.R2). Until it is built the registry stands an absent engine in for it. */
export interface ScoreEngine extends AgentEngine {
  readonly engine: 'score'
  /** Whether another turn can start now; with an agent, one of that agent. */
  hasPlace(agentId?: string): boolean
  workspaceOf(agentId: string): string | null
  /** A turn that nobody watches and that only reads (RT.U5-1). Tests hand in engines without it. */
  look?: Looks['look']
  recover(): Promise<void>
  close(): Promise<void>
}

export interface EngineRegistry {
  /** Who runs the agent's new turns; null for an agent of an engine this version doesn't run. */
  engineOf(agentId: string): Engine | null
  /** New work: the agent's engine now. Throws 422 with a sentence (and `details.notice`) when it has none or was removed. */
  engineFor(agentId: string): AgentEngine
  /**
   * Stop, decisions and answers: the engine stored on the run. Without a run (a rewind, a compaction: they are about the
   * agent's session) the agent's own. An engine that no longer starts anything still settles what it started.
   */
  engineOfRun(runId: string | null, agentId: string): AgentEngine
  /** Whether its engine can start another turn now; only Score's own has a limit of its own. */
  hasPlace(agentId: string): boolean
  /** Why the agent can't run (its engine is turned off), or null. */
  offReason(agentId: string): string | null
  /** The whole team, each agent once, from its own engine. */
  listAgents(): Promise<AgentSummary[]>
  listAgentDetails(): Promise<AgentDetail[]>
  /** The folder the agent works in, and the terminal backend of a Hermes one. */
  workspaceOf(agentId: string): Promise<{ cwd: string | null; backend: string | null }>
}

interface Parts {
  raw: HermesPort
  db: ScoreDb | undefined
  coding: CodingRuntime | undefined
  score: ScoreEngine | undefined
  layer: ((guarded: HermesPort) => HermesPort) | undefined
  own: OwnWork | undefined
  desks: ScreenPort | undefined
}
const parts = new WeakMap<object, Parts>()

/**
 * Builds the guarded port over the raw one. Given a port built here it returns the same object, unless a coding runtime or a
 * layer is added; then it builds again from the same raw port, so a guard never wraps a guard. `layer` puts something that
 * only knows Hermes (the agent directory of live mode) between the guard and the callers; it never sees the raw port. `own`
 * (RT.R5-6) answers its members before all of that: tasks and repeating jobs, of which Hermes keeps only its old ones.
 * `desks` (RT.R6-7) does so for the screens of Score's agents.
 */
export function enginePort(options: {
  /** Tests hand in ports with only the members they need. */
  port: Partial<HermesPort>
  db?: ScoreDb | undefined
  coding?: CodingRuntime | undefined
  score?: ScoreEngine | undefined
  layer?: Parts['layer']
  own?: OwnWork | undefined
  desks?: ScreenPort | undefined
}): EnginePort {
  const known = parts.get(options.port)
  const next: Parts = {
    raw: known?.raw ?? (options.port as HermesPort),
    db: options.db ?? known?.db,
    coding: options.coding ?? known?.coding,
    score: options.score ?? known?.score,
    layer: options.layer ?? known?.layer,
    own: options.own ?? known?.own,
    desks: options.desks ?? known?.desks,
  }
  if (
    known &&
    known.db === next.db &&
    known.coding === next.coding &&
    known.score === next.score &&
    known.layer === next.layer &&
    known.own === next.own &&
    known.desks === next.desks
  )
    return options.port as EnginePort
  const guarded = guardHermes(next.raw, {
    isHermes: (id) => inHermes(next.db, id),
    left: (id) => (next.db && isLeftInHermes(next.db.sqlite, id) ? leftInHermes() : null),
    engineName: (id) => engineLabel(next.db ? runtimeOfAgent(next.db.sqlite, id) : 'hermes'),
    joinsRooms: (id) => next.db === undefined || joinsRooms(next.db.sqlite, id),
  })
  const surface = next.layer ? next.layer(guarded) : guarded
  const engines = registry(next, surface)
  const screens = next.desks && screensByEngine(next.desks, surface, (id) => engines.engineOf(id))
  const port = new Proxy(surface, {
    get(target, property): unknown {
      if (property === 'engines') return engines
      if (property === 'desks') return next.desks
      const from =
        [next.own, screens].find((part) => part && Object.hasOwn(part, property)) ?? target
      return Reflect.get(from, property, from)
    },
  }) as EnginePort
  parts.set(port, next)
  return port
}

/** An agent of the team that Hermes runs. One that was left there is none: no call may reach its profile. */
const inHermes = (db: ScoreDb | undefined, id: string): boolean =>
  db === undefined || (engineOf(db.sqlite, id) === 'hermes' && !isLeftInHermes(db.sqlite, id))

function registry({ raw, db, coding, score }: Parts, hermes: HermesPort): EngineRegistry {
  const ofHermes = hermesEngine(raw, hermes)
  const ofCoding = coding ? codingEngine(coding) : undefined
  const runtimeOf = (agentId: string) => (db ? runtimeOfAgent(db.sqlite, agentId) : 'hermes')

  const offReason = (agentId: string): string | null => {
    const runtime = runtimeOf(agentId)
    if (!isCodingRuntime(runtime)) return null
    // The runtime's own answer: tests of the launcher run every program, a server only the offered ones.
    if (coding) return coding.turnedOffReason(agentId)
    return engineOfRuntime(runtime) === null ? engineOffSentence(runtime) : null
  }
  /** The engine behind a stored runtime name, also when it starts nothing any more. */
  const keeper = (runtime: string): AgentEngine => {
    if (runtime === 'hermes') return ofHermes
    if (isCodingRuntime(runtime)) return ofCoding ?? absentEngine(runtime, 'codex')
    // Any other name is an engine this version doesn't know: its run isn't Score's to touch.
    return runtime === 'score' && score ? score : absentEngine(runtime, 'score')
  }

  /** The coding agents that still are one: a profile may give an id to another engine while its coding row stays. */
  const codingAgents = async (): Promise<AgentDetail[]> =>
    ((await ofCoding?.agents()) ?? []).filter(
      ({ id }) => db === undefined || !hasLeftCoding(db.sqlite, id),
    )

  // Hermes' list can be one that was read before an agent moved or was left there, so it is looked through again here.
  return {
    engineOf: (agentId) => engineOfRuntime(runtimeOf(agentId)),
    engineFor(agentId) {
      if (
        db &&
        (isRemovedProfile(db.sqlite, agentId) ||
          (isCodingRuntime(runtimeOf(agentId)) && !getCodingAgent(db.sqlite, agentId)))
      ) {
        const message = 'This agent was removed, so it can’t take new work.'
        throw new HttpError(422, 'agent_removed', message, { notice: message })
      }
      if (db && isLeftInHermes(db.sqlite, agentId)) throw leftInHermes()
      const reason = offReason(agentId)
      if (reason) {
        const label = engineLabel(runtimeOf(agentId))
        throw new HttpError(422, 'cli_not_installed', reason, {
          notice: `${label} can't run: ${reason}`,
          cause: 'engine_off',
        })
      }
      return keeper(runtimeOf(agentId))
    },
    engineOfRun(runId, agentId) {
      const run =
        db && runId !== null
          ? (db.sqlite.prepare('SELECT runtime FROM runs WHERE id = ?').get(runId) as
              { runtime: string } | undefined)
          : undefined
      return keeper(run?.runtime ?? runtimeOf(agentId))
    },
    offReason,
    hasPlace: (agentId) => runtimeOf(agentId) !== 'score' || (score?.hasPlace(agentId) ?? true),
    async listAgents() {
      const own = (await hermes.listAgents())
        .filter(({ id }) => inHermes(db, id))
        .map((agent) => ({ ...agent, engine: 'hermes' as const }))
      return [
        ...own,
        ...(await codingAgents()).map((agent) => summaryOf(agent)),
        ...((await score?.agents()) ?? []).map((agent) => summaryOf(agent)),
      ]
    },
    async listAgentDetails() {
      const own = (await ofHermes.agents())
        .filter(({ id }) => inHermes(db, id))
        .map((agent) => ({ ...agent, engine: 'hermes' as const }))
      return [
        ...own,
        ...(await codingAgents()).map((agent) => ({
          ...agent,
          engine: engineOfRuntime(agent.runtime),
        })),
        ...((await score?.agents()) ?? []).map((agent) => ({ ...agent, engine: 'score' as const })),
      ]
    },
    async workspaceOf(agentId) {
      if (runtimeOf(agentId) === 'score')
        return { cwd: score?.workspaceOf(agentId) ?? null, backend: null }
      if (!isCodingRuntime(runtimeOf(agentId))) return hermes.readWorkspaceConfig(agentId)
      return { cwd: getCodingAgent(db!.sqlite, agentId)?.workspace ?? null, backend: null }
    },
  }
}

function summaryOf(agent: AgentDetail): AgentSummary {
  const { id, name, role, style, status, activity, model, served, runtime, runtimeNote } = agent
  return {
    id,
    name,
    role,
    style,
    status,
    activity,
    model: model ? { id: model.id, label: model.label } : null,
    served,
    engine: engineOfRuntime(runtime),
    ...(runtime === undefined ? {} : { runtime }),
    ...(runtimeNote === undefined ? {} : { runtimeNote }),
  }
}
