export { seedFakeAttempts } from './fake/attempts-seed.ts'
import { ProfileNameSchema } from '@score/contract'
import type { Config } from '../config.ts'
import { extraFakeAgents } from './fake/extra-agent.ts'
import { FakePort } from './fake/fake-port.ts'
import { LivePort } from './live/live-port.ts'
import type { HermesSource } from '../domain/hermes-copy/types.ts'
import { createFakeCopySource } from './fake/copy-source.ts'
import { createCopySource } from './live/copy-source.ts'
import { GATEWAY_URL } from './live/gateway-client.ts'
import { resolveHermesHome } from './live/paths.ts'
import type { HermesPort, HermesPortDeps } from './port.ts'

export type { HermesPort, HermesPortDeps, ObservationSink, Scheduler } from './port.ts'
// The shapes in the members of engines/port.ts.
export type {
  BotTakeResult,
  CompactSessionResult,
  CompatibilityEvaluation,
  CreateTaskSchema,
  DecisionDeliveryRequestSchema,
  PatchTaskSchema,
  RewindSessionResult,
  TaskFilter,
} from './port.ts'
export type { AgentFile, AgentFileName } from './agent-files.ts'
export type { AgentTool } from './agent-tabs.ts'
export type { ProfileManagementPort, SubagentSetupPort } from './profile-management.ts'
export type { StartRunRequest } from './start-run-request.ts'
export type { OutsideSessionFact, OutsideSessionHistory } from './outside-sessions.ts'
export {
  AgentFileConflictError,
  AgentFileNameSchema,
  EtagSchema,
  assertFileContent,
} from './agent-files.ts'
export { inspectProfileArchive } from './archive-inspect.ts'
export { resolveHermesHome } from './live/paths.ts'
export { MCP_SERVER_NAME, mcpAddCommand } from './mcp-command.ts'
export { loadBridgeBootstrap } from './bridge/bootstrap.ts'
export {
  registerBridgeRoutes,
  registerBridgeCredentialGuard,
  type BridgeDeps,
} from './bridge/routes.ts'
export { RewindBroker } from './bridge/rewind-broker.ts'
export { getBridgeStatus } from './bridge/registry.ts'
export { sweepKanbanDenials } from './live/kanban-denials.ts'
export { createScreenshotImporter } from './bridge/screenshots.ts'
export { pruneBridge } from './bridge/retention.ts'
export { pruneKanbanAttempts } from './live/kanban-attempts/retention.ts'
export { kanbanAttemptsEnabled } from './live/kanban-attempts/types.ts'

export function createHermesPort(
  config: Pick<
    Config,
    | 'mode'
    | 'fakeSpeed'
    | 'fakeLoop'
    | 'home'
    | 'hermesHome'
    | 'hermesUrl'
    | 'bridgeInstallUrl'
    | 'bridgeInstallRef'
  > &
    Partial<Pick<Config, 'fakeHermes'>>,
  deps: HermesPortDeps = {},
): HermesPort {
  // Dev/test only: aim the Settings provider routes at one profile (the live sign-in check uses a test profile).
  const settingsProfile = ProfileNameSchema.safeParse(process.env.SCORE_SETTINGS_PROFILE)
  return config.mode === 'fake'
    ? config.fakeHermes
      ? new FakePort(config.fakeSpeed, { ...deps, fakeAgents: extraFakeAgents() })
      : new FakePort(config.fakeSpeed, deps, config.fakeLoop, undefined, true)
    : new LivePort({
        ...deps,
        scoreHome: config.home,
        ...(config.hermesHome ? { hermesHome: config.hermesHome } : {}),
        ...(settingsProfile.success ? { settingsProfile: settingsProfile.data } : {}),
        ...(config.hermesUrl ? { baseUrl: config.hermesUrl } : {}),
        ...(config.bridgeInstallUrl ? { bridgeInstallUrl: config.bridgeInstallUrl } : {}),
        ...(config.bridgeInstallRef ? { bridgeInstallRef: config.bridgeInstallRef } : {}),
      })
}

/**
 * All that the copy of an agent may know of Hermes (RT.R7). It gets the port of `createHermesPort`: the guard would keep the
 * state of the shared gateway from it once `default` has moved, and it only has members that read.
 */
export const createHermesCopySource = (
  config: Pick<Config, 'mode' | 'hermesHome'>,
  port: HermesPort,
): HermesSource =>
  config.mode === 'fake'
    ? createFakeCopySource()
    : createCopySource({ hermesHome: resolveHermesHome(config.hermesHome), port })

/** Which Hermes this server reads and calls. Said at each start, so that a rehearsal on a copy can be told from the real one. */
export const hermesPlaces = (config: Pick<Config, 'hermesHome' | 'hermesUrl'>): string =>
  `Hermes: folder ${resolveHermesHome(config.hermesHome)}, gateway ${config.hermesUrl ?? GATEWAY_URL}`

// The fake adapter and its scripted orchestration lead (PLAN 7.5a): fake mode and tests only.
export { FakePort } from './fake/fake-port.ts'
export { extraFakeAgents } from './fake/extra-agent.ts'
export { jobsOfPort } from './fake/copy-source.ts'
export { attachFakeLead } from './fake/fake-lead.ts'
export {
  CreateRoutineSchema,
  PatchRoutineSchema,
  TaskActionRequestSchema,
  hermesTaskAction,
  matchesTask,
} from './port.ts'
export {
  HubQuerySchema,
  InstallSkillSchema,
  PatchToolSchema,
  SetModelSchema,
  ToolIdSchema,
} from './agent-tabs.ts'
export { drifted, expectedConfig, goAheadRule, type ApprovalConfig } from './approvals.ts'
export {
  ALWAYS_BLOCKED_KEYS,
  isKnownPatternKey,
  KNOWN_PATTERN_KEYS,
} from '../domain/engine/pattern-keys.ts'
export { ProfileInventorySchema } from './profile-management.ts'
// 3.15.0: updating Hermes from Settings › System.
export type { HermesUpdates } from './live/updates.ts'
export { createLiveHermesUpdates } from './live/updates-live.ts'
export { createFakeHermesUpdates } from './fake/updates-fake.ts'
