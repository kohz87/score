import { HttpError } from '../errors.ts'
import type { ServerPort } from './port.ts'

const refuse = (): Promise<never> =>
  Promise.reject(new HttpError(409, 'unsupported', 'There is no Hermes here.'))
const missing = (what: string) => (): Promise<never> =>
  Promise.reject(new HttpError(404, 'not_found', `Couldn’t find that ${what}.`))
/** Score's own agents and those of the coding programs never get here, so it is one that nobody has. */
const nobody = missing('agent')
/** A new one for each caller, which may change what it gets. */
const empty = <T>(): Promise<T[]> => Promise.resolve([])

/**
 * The port where no Hermes was ever seen: lists are empty, and whatever would read or change something in Hermes is refused.
 * Fake mode has this one, so it shows what a person without Hermes has. `absentEngine` says the same for the turns.
 */
export function absentPort({ mode, frozen }: PortFacts): ServerPort {
  return {
    mode,
    start: () => Promise.resolve(),
    stop: () => Promise.resolve(),
    status: () => ({
      hermes: {
        ...{ version: null, reachable: false, apiServer: false, neverSeen: true },
        ...{ capabilities: [], servedProfiles: [] },
      },
      bridge: { producers: 0, lastSeenAt: null, isolation: 'unknown' },
      compatibility: { fingerprint: 'absent', tested: true, disabled: [] },
      agentIsolation: 'same_user',
      degraded: [],
    }),
    executionHold: () => frozen?.() ?? null,
    sessionContinuation: () => 'new_session',

    listAgents: empty,
    listAgentDetails: empty,
    listTasks: empty,
    getTask: missing('task'),
    listOutsideSessions: () => Promise.resolve({ items: [], unavailable: [] }),
    readOutsideSession: () => Promise.resolve(null),
    reportFacts: () => Promise.resolve({ tasks: [], spendUsd: {} }),
    journeyFacts: () => Promise.resolve({ tasks: [], skills: [], memory: [] }),
    listProviders: empty,
    listModels: empty,
    listConnections: () => Promise.resolve({ toolServers: [], messaging: [] }),
    searchConfig: empty,
    searchSkillHub: empty,
    subagentSetup: () => Promise.resolve({ agents: [] }),
    listRoutines: (agentId) => (agentId === undefined ? empty() : nobody()),
    pinFollowingRoutines: empty,

    // Nothing of it can be running here, so each is a definite answer rather than one to ask for again.
    startRun: refuse,
    stopRun: () => Promise.resolve('not_running'),
    deliverDecision: () => Promise.resolve('failed'),
    answerQuestion: () => Promise.resolve('not_pending'),
    rewindSession: () => Promise.resolve({ status: 'skipped', reason: 'no_session' }),

    createTask: refuse,
    patchTask: missing('task'),
    taskAction: missing('task'),
    createRoutine: refuse,
    patchRoutine: missing('repeating job'),
    deleteRoutine: missing('repeating job'),
    runRoutine: missing('repeating job'),
    moveRoutine: missing('repeating job'),
    readRoutineOutputs: empty,

    botScreenStatus: nobody,
    botScreenFrame: nobody,
    readAgentFile: nobody,
    writeAgentFile: nobody,
    setAgentModel: nobody,
    readModelSettings: refuse,
    updateModelSettings: refuse,
    listSkills: nobody,
    installSkill: nobody,
    setSkillEnabled: nobody,
    listMemory: nobody,
    addMemory: nobody,
    deleteMemory: nobody,
    listAgentChannels: nobody,
    setToolEnabled: nobody,
    readWorkspaceConfig: nobody,
    setWorkspaceCwd: nobody,
    readRunsOn: nobody,
    setRunsOn: nobody,
    readAgentTodos: nobody,
    listPlugins: nobody,
    setPluginEnabled: nobody,
    readApprovals: nobody,
    updateApprovals: nobody,
    restartGateway: nobody,
    connectProvider: refuse,
    getSignIn: refuse,
    cancelSignIn: refuse,
    addProviderKey: refuse,
    addLocalProvider: refuse,
    removeProvider: refuse,
    addToolServer: refuse,
    removeToolServer: refuse,
    connectMessaging: refuse,
    messagingFields: refuse,
    saveMessaging: refuse,
    removeMessaging: refuse,
    checkHermes: refuse,
    acceptHermes: refuse,
    previewConfig: refuse,
    applyConfig: refuse,
    applySubagentSetup: refuse,
    refreshSubagentPolicies: () => undefined,
    subagentConfig: refuse,
    setSubagentConfig: refuse,
    profileInventory: refuse,
    profileExportPath() {
      throw new HttpError(409, 'unsupported', 'There is no Hermes here.')
    },
    profileStep: refuse,
    describeProfile: refuse,
  }
}

export interface PortFacts {
  mode: ServerPort['mode']
  /** Why Score holds all agent work, or null. */
  frozen?: (() => string | null) | undefined
}
