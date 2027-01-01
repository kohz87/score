import type { FastifyInstance } from 'fastify'
import type { SystemStatus } from '@score/contract'
import type { BuildAppOptions } from './app-options.ts'
import type { Config } from './config.ts'
import type { ScoreDb } from './db/index.ts'
import type { Ingest } from './hub/ingest.ts'
import { registerWorkspaceBaseRoutes } from './http/workspace-base.ts'
import { workspaceBase } from './workspace/base.ts'
import type { EnginePort } from './engines/registry.ts'
import type { CodingRuntime } from './runtimes/coding/service.ts'
import type { SecurityPassword } from './auth/security-password.ts'
import type { UpdateFetcher } from './domain/about.ts'
import type { StreamRouteOptions } from './http/stream.ts'
import type { ScoreParts } from './start-server-score.ts'
import type { WebAssets } from './http/web-assets.ts'
import type { MediaStore } from './media/store.ts'
import { serverOrigin } from './config.ts'
import { allowedOriginsFor } from './auth/csrf.ts'
import { PasskeyService } from './auth/passkeys.ts'
import { createFakeHermesUpdates, createLiveHermesUpdates } from './hermes/index.ts'
import { pidfdSupport } from './runtimes/coding/pidfd-signal.ts'
import { registerAboutRoutes } from './http/about.ts'
import { registerBotTakeoverRoutes } from './http/bot-takeover.ts'
import { registerCodingAgentRoutes } from './http/coding-agents.ts'
import { registerCodingSignInRoutes } from './http/coding-sign-in.ts'
import { registerWorkAppRoutes } from './http/work-apps.ts'
import { registerGoalCommandRoutes } from './http/goal-commands.ts'
import { registerLongWorkSettingsRoutes } from './http/long-work-settings.ts'
import { registerHermesUpdateRoutes } from './http/hermes-update.ts'
import { registerRunningRoutes } from './http/running.ts'
import { registerWorkStatusRoutes } from './http/work-status.ts'
import { registerSubagentSetupRoutes } from './http/subagent-setup.ts'
import { registerHttpsGuide } from './http/https-guide.ts'
import { registerLogRoutes } from './http/logs.ts'
import { registerMcpServerRoutes } from './http/mcp-servers.ts'
import { registerConnectorProgramRoutes } from './http/connector-programs.ts'
import { registerMcpSignInRoutes } from './http/mcp-sign-ins.ts'
import { registerModelProviderRoutes } from './http/model-providers.ts'
import { registerWebSearchRoutes } from './http/web-search.ts'
import { registerSessionRoutes } from './http/session.ts'
import { registerShareRoutes } from './http/shares.ts'
import { registerStreamRoute } from './http/stream.ts'
import { registerSystemRoutes } from './http/system.ts'
import { registerWebAssets } from './http/web-assets.ts'
import type { ServerDesks } from './start-server-desks.ts'
import { registerTerminal } from './app-terminal.ts'
import { keyDoorOf } from './app-key-door.ts'

export interface SystemRouteDeps {
  app: FastifyInstance
  config: Config
  db: ScoreDb | undefined
  ingest: Ingest | undefined
  port: EnginePort
  /** The same, but its agents are read from Hermes now. */
  freshPort: EnginePort
  coding: CodingRuntime | undefined
  score: ScoreParts | undefined
  /** Told after an agent is gone, with the goals that ended with it. */
  removed: (agentId: string, goals: string[]) => void
  clock: (() => number) | undefined
  securityPassword: SecurityPassword | undefined
  getSystemStatus: () => SystemStatus
  getEpoch: (() => string) | undefined
  updateFetcher: UpdateFetcher | undefined
  streamOptions: Pick<StreamRouteOptions, 'heartbeatMs' | 'fanoutOptions'> | undefined
  webAssets: WebAssets | undefined
  networkDoor: BuildAppOptions['networkDoor']
  mediaStore: MediaStore | undefined
  https: BuildAppOptions['https']
  terminal: BuildAppOptions['terminal']
  desks: Pick<ServerDesks, 'running'> | undefined
}

export function registerSystemAndSessionRoutes({
  app,
  config,
  db,
  ingest,
  port,
  freshPort,
  coding,
  score,
  removed,
  clock,
  securityPassword,
  getSystemStatus,
  getEpoch,
  updateFetcher,
  streamOptions,
  webAssets,
  networkDoor,
  mediaStore,
  https,
  terminal,
  desks,
}: SystemRouteDeps): void {
  if (db && ingest && coding)
    registerCodingAgentRoutes(app, {
      coding,
      port,
      db,
      ingest,
      security: securityPassword,
      workspaceBase: () => workspaceBase(config, db).base,
      onRemoved: removed,
      ...(clock ? { clock } : {}),
    })
  if (db && coding) {
    const settings = { db, coding, security: securityPassword, clock }
    registerWorkAppRoutes(app, settings)
    registerRunningRoutes(app, { db, coding })
    if (ingest) registerWorkStatusRoutes(app, { db, ingest, coding, screensOn: desks?.running })
    registerLongWorkSettingsRoutes(app, settings)
    registerGoalCommandRoutes(app, { db, security: securityPassword, clock })
  }
  if (coding) registerCodingSignInRoutes(app, { signIn: coding.signIn, security: securityPassword })
  if (score && db) {
    const { mcp } = score.tools
    registerMcpServerRoutes(app, { db, ...mcp, security: securityPassword, clock })
    if (mcp.programs)
      registerConnectorProgramRoutes(app, {
        ...{ db, programs: mcp.programs, security: securityPassword },
      })
    registerMcpSignInRoutes(app, { db, ...mcp, security: securityPassword, clock })
    const keyDoor = keyDoorOf(score, freshPort, securityPassword)
    registerModelProviderRoutes(app, { ...keyDoor, db, provider: score.provider, clock })
    registerWebSearchRoutes(app, { ...keyDoor, db, ...score.webSearch, clock })
  }
  if (db) registerWorkspaceBaseRoutes(app, { config, db })
  const terminalUnavailable = registerTerminal({
    app,
    config,
    db,
    port,
    coding,
    securityPassword,
    https,
    terminal,
  })
  const pairingOrigin = config.remote || config.serveWeb ? serverOrigin(config) : config.webOrigin
  const allowed = allowedOriginsFor(config)
  const doors = { origins: () => networkDoor?.origins() ?? [] }
  const passkeyOrigins = {
    has: (origin: string) => allowed.has(origin) || doors.origins().includes(origin),
  }
  registerSessionRoutes(
    app,
    app.pairing,
    Boolean(config.remote?.tlsCert),
    pairingOrigin,
    securityPassword,
    config.remote ? config.remote.origins : [pairingOrigin],
    db ? new PasskeyService(db, clock, passkeyOrigins) : undefined,
    { enabled: app.hasDecorator('terminals'), unavailable: terminalUnavailable },
    doors,
  )
  if (db)
    registerShareRoutes(app, {
      db,
      port,
      security: securityPassword,
      media: mediaStore,
      origin: serverOrigin(config),
      ...(clock ? { clock } : {}),
    })
  registerSystemRoutes(app, getSystemStatus)
  registerSubagentSetupRoutes(app, { port, db, ingest })
  // 3.15.0 (owner): update Hermes from Settings › System (a simulated flow in fake mode).
  if (db)
    registerBotTakeoverRoutes(app, {
      port,
      db,
      security: securityPassword,
      ...(clock ? { clock } : {}),
    })
  registerHermesUpdateRoutes(app, {
    updates:
      config.mode === 'live' && db
        ? createLiveHermesUpdates({ db, port, config })
        : config.mode === 'fake'
          ? createFakeHermesUpdates()
          : undefined,
    security: securityPassword,
    db,
    ...(clock ? { clock } : {}),
  })
  registerLogRoutes(app, config.logFile)
  registerAboutRoutes(app, {
    config,
    db,
    getSystemStatus,
    ...(updateFetcher ? { fetcher: updateFetcher } : {}),
    ...(clock ? { clock } : {}),
  })
  if (db && ingest && getEpoch) {
    registerStreamRoute(app, {
      db,
      ingest,
      getEpoch,
      getSystemStatus,
      remote: Boolean(config.remote),
      ...streamOptions,
    })
  }
  // Which interpreter signals coding-agent processes through pidfds (Y1); shows in Settings > Logs.
  if (coding)
    app.addHook('onReady', async () => {
      const support = pidfdSupport()
      if (support.python) app.log.info(support.detail)
      else app.log.warn(support.detail)
    })
  if (config.remote) registerHttpsGuide(app, config)
  if (webAssets) registerWebAssets(app, webAssets, config.remote ? 'tls' : undefined)
}
