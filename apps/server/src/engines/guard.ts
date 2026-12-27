import { HttpError } from '../errors.ts'
import type { HermesPort } from '../hermes/index.ts'
import { noTasks, ownerOfRoutine } from './own-work.ts'

// The one guard in front of the Hermes port (RT-runtime.md 2.2). Agent ids are shared by all engines and a Hermes profile may
// carry the name of an agent another engine runs, so a call for that agent must never reach the profile.

type Args<K extends keyof HermesPort> = Required<HermesPort>[K] extends (
  ...args: infer A
) => unknown
  ? A
  : never
type Result<K extends keyof HermesPort> = Required<HermesPort>[K] extends (
  ...args: never
) => infer R
  ? Awaited<R>
  : never
type Keep = (ids: readonly string[]) => string[]
type Ids = readonly (string | null | undefined)[]
/** A refusal in words of its own, for the agent it is about. */
type Refusal = (agentId: string, facts: GuardFacts) => HttpError

export type GuardRule<K extends keyof HermesPort> =
  /** Names no agent. */
  | { kind: 'open' }
  /** Names these agents: refused when one of them isn't Hermes's. `sync` methods throw, the others reject. */
  | { kind: 'ids'; ids: (...args: Args<K>) => Ids; sync?: true; error?: Refusal }
  /** Asks about a list of agents: the others are left out of the question. */
  | { kind: 'ask'; ask: (keep: Keep, ...args: Args<K>) => Args<K> }
  /** Answers with a list of agents: the others are left out of the answer. */
  | { kind: 'answer'; answer: (keep: Keep, result: Result<K>) => Result<K> }

const open = { kind: 'open' } as const
const first = { kind: 'ids', ids: (agentId: string) => [agentId] } as const
const inRequest = { kind: 'ids', ids: (req: { agentId: string }) => [req.agentId] } as const
const routine = { kind: 'ids', ids: (id: string) => [ownerOfRoutine(id)] } as const
/** Asked for when it is needed: `own-work.ts` reaches back to this folder. */
const tasks: Refusal = (agentId, facts) => noTasks(agentId, facts)

/** Every member of the port. The type makes a new one fail to compile until it has a rule; an unlisted one is refused. */
export const GUARD_RULES: { readonly [K in keyof Required<HermesPort>]: GuardRule<K> } = {
  mode: open,
  start: open,
  stop: open,
  status: open,
  executionHold: open,
  sessionContinuation: open,

  listAgents: {
    kind: 'answer',
    answer: (keep, agents) => {
      const ids = new Set(keep(agents.map((agent) => agent.id)))
      return agents.filter((agent) => ids.has(agent.id))
    },
  },
  listAgentDetails: {
    kind: 'answer',
    answer: (keep, agents) => {
      const ids = new Set(keep(agents.map((agent) => agent.id)))
      return agents.filter((agent) => ids.has(agent.id))
    },
  },

  startRun: inRequest,
  stopRun: inRequest,
  rewindSession: inRequest,
  compactSession: inRequest,
  sessionContext: inRequest,
  answerQuestion: inRequest,
  deliverDecision: { kind: 'ids', ids: (req) => [req.profile] },

  listTasks: { kind: 'ids', ids: (filter) => [filter?.agent] },
  getTask: open,
  // Since RT.R5 nobody calls Hermes' `createTask` or `createRoutine`: new ones are Score's (own-work.ts, and
  // scripts/own-work-static.test.mjs). They go with RT.R7.
  createTask: { kind: 'ids', ids: (req) => [req.assignee, req.reviewer], error: tasks },
  patchTask: { kind: 'ids', ids: (_id, req) => [req.assignee, req.reviewer], error: tasks },
  taskAction: { kind: 'ids', ids: (req) => [req.author] },

  reportFacts: { kind: 'ask', ask: (keep, req) => [{ ...req, agentIds: keep(req.agentIds) }] },
  journeyFacts: { kind: 'ask', ask: (keep, req) => [{ ...req, agentIds: keep(req.agentIds) }] },
  sessionCosts: { kind: 'ask', ask: (keep, req) => [{ ...req, agentIds: keep(req.agentIds) }] },
  reportHistoryRows: { kind: 'ask', ask: (keep, now, agentIds) => [now, keep(agentIds)] },
  listOutsideSessions: { kind: 'ask', ask: (keep, agentIds) => [keep(agentIds)] },
  readOutsideSession: first,

  botScreenStatus: first,
  botScreenFrame: first,
  botScreenHeld: first,
  botScreenTake: first,
  botScreenInput: first,
  botScreenHeartbeat: { ...first, sync: true },
  botScreenHandBack: first,

  listRoutines: first,
  createRoutine: first,
  pinFollowingRoutines: first,
  patchRoutine: routine,
  deleteRoutine: routine,
  runRoutine: routine,
  readRoutineOutputs: routine,
  moveRoutine: { kind: 'ids', ids: (id, agentId) => [ownerOfRoutine(id), agentId] },

  readAgentFile: first,
  writeAgentFile: first,
  setAgentModel: first,
  readModelSettings: first,
  updateModelSettings: first,
  listSkills: first,
  installSkill: first,
  setSkillEnabled: first,
  searchSkillHub: open,
  listMemory: first,
  addMemory: first,
  deleteMemory: first,
  listAgentChannels: first,
  setToolEnabled: first,
  readWorkspaceConfig: first,
  setWorkspaceCwd: first,
  readRunsOn: first,
  setRunsOn: first,
  readAgentTodos: first,
  listPlugins: first,
  setPluginEnabled: first,
  readApprovals: first,
  updateApprovals: first,
  mcpTools: first,
  interactiveCommand: { ...first, sync: true },
  restartGateway: first,

  listProviders: open,
  listModels: open,
  connectProvider: open,
  getSignIn: open,
  cancelSignIn: open,
  addProviderKey: open,
  addLocalProvider: open,
  removeProvider: open,
  listConnections: {
    kind: 'answer',
    answer: (keep, connections) => ({
      ...connections,
      toolServers: connections.toolServers.map((server) =>
        server.usedBy === 'everyone' ? server : { ...server, usedBy: keep(server.usedBy) },
      ),
    }),
  },
  addToolServer: open,
  removeToolServer: open,
  connectMessaging: open,
  messagingFields: open,
  saveMessaging: { kind: 'ids', ids: (_platform, req) => [req.agentId] },
  removeMessaging: { kind: 'ids', ids: (_platform, agentId) => [agentId] },
  checkHermes: open,
  acceptHermes: open,
  searchConfig: open,
  previewConfig: open,
  applyConfig: open,

  subagentSetup: {
    kind: 'answer',
    answer: (keep, setup) => {
      const ids = new Set(keep(setup.agents.map((agent) => agent.agentId)))
      return { ...setup, agents: setup.agents.filter((agent) => ids.has(agent.agentId)) }
    },
  },
  applySubagentSetup: { kind: 'ids', ids: (agentIds) => agentIds },
  refreshSubagentPolicies: open,
  subagentConfig: first,
  setSubagentConfig: first,

  profileInventory: { kind: 'ids', ids: (name, cloneFrom) => [name, cloneFrom] },
  profileExportPath: { ...first, sync: true },
  profileStep: {
    kind: 'ids',
    ids: (_step, context) => [context.targetName, context.input?.cloneFrom],
  },
  describeProfile: first,
}

export interface GuardFacts {
  isHermes(agentId: string): boolean
  /** The name of the engine behind an id that isn't Hermes's, for the refusal. */
  engineName(agentId: string): string
  /** The refusal for an agent that was left in Hermes: its profile there is none of Score's business any more. */
  left?(agentId: string): HttpError | null
  /** Whether it may work in rooms with others. */
  joinsRooms(agentId: string): boolean
}

/** The Hermes port as everything outside the Hermes engine sees it. */
export function guardHermes(port: HermesPort, facts: GuardFacts): HermesPort {
  const keep: Keep = (ids) => ids.filter((id) => facts.isHermes(id))
  return new Proxy(port, {
    get(target, property) {
      const value: unknown = Reflect.get(target, property, target)
      if (typeof value !== 'function') return value
      const method = value as (...args: unknown[]) => unknown
      // The table is typed per method; here only its shape matters.
      const rule = (Object.hasOwn(GUARD_RULES, property)
        ? GUARD_RULES[property as keyof HermesPort]
        : undefined) as unknown as AnyRule | undefined
      if (!rule)
        return () => {
          throw new Error(`The Hermes guard has no rule for ${String(property)}.`)
        }
      return (...args: unknown[]): unknown => {
        if (rule.kind === 'ids') {
          const other = rule
            .ids(...args)
            .find((id) => typeof id === 'string' && !facts.isHermes(id))
          if (typeof other === 'string') {
            const error =
              facts.left?.(other) ??
              rule.error?.(other, facts) ??
              unsupported(facts.engineName(other))
            if (rule.sync) throw error
            return Promise.reject(error)
          }
        }
        if (rule.kind === 'answer')
          return Promise.resolve(method.apply(target, args)).then((all) => rule.answer(keep, all))
        return method.apply(target, rule.kind === 'ask' ? rule.ask(keep, ...args) : args)
      }
    },
  })
}

type AnyRule =
  | { kind: 'open' }
  | { kind: 'ids'; ids: (...args: unknown[]) => Ids; sync?: true; error?: Refusal }
  | { kind: 'ask'; ask: (keep: Keep, ...args: unknown[]) => unknown[] }
  | { kind: 'answer'; answer: (keep: Keep, result: unknown) => unknown }

export const unsupported = (engine: string): HttpError =>
  new HttpError(409, 'unsupported', `${engine} agents don’t have this: it’s a Hermes feature.`)
