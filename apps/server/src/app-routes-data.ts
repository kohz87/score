import { HermesCopyTargetSchema } from '@score/contract'
import { join } from 'node:path'
import type { FastifyInstance } from 'fastify'
import type { Config } from './config.ts'
import type { ScoreDb } from './db/index.ts'
import type { Ingest } from './hub/ingest.ts'
import type { EnginePort } from './engines/registry.ts'
import { isCodingRuntime } from './engines/engine-of.ts'
import type { HermesSource } from './domain/hermes-copy/types.ts'
import type { CodingRuntime } from './runtimes/coding/service.ts'
import type { KnowledgeVault } from './knowledge/vault.ts'
import type { MediaStore } from './media/store.ts'
import type { SecurityPassword } from './auth/security-password.ts'
import type { ServerDesks } from './start-server-desks.ts'
import type { ScoreParts } from './start-server-score.ts'
import type { AgentWorkspaces } from './workspace/agent-workspace.ts'
import { KnowledgeAgentApi } from './knowledge/agent-api.ts'
import { ZipStaging } from './knowledge/staging.ts'
import { McpAccessStore } from './mcp/access.ts'
import { registerAgentRoutes } from './http/agents.ts'
import { registerAgentTabRoutes } from './http/agent-tabs.ts'
import { registerCurrencyRoutes } from './http/currency.ts'
import { desktopsOff } from './http/desktops-off.ts'
import { registerKnowledgeAgentRoutes } from './http/knowledge-agents.ts'
import { registerMemoryNoteRoutes } from './http/knowledge-memory.ts'
import { registerKnowledgeRoutes } from './http/knowledge.ts'
import { registerMcpAccessRoutes } from './http/mcp-access.ts'
import { registerPriceRoutes } from './http/prices.ts'
import { registerProfileRoutes } from './http/profiles.ts'
import { registerReportRoutes } from './http/reports.ts'
import { registerRoutineRoutes } from './http/routines.ts'
import { registerRulesRoutes } from './http/rules.ts'
import { registerRunsOnRoutes } from './http/agent-runs-on.ts'
import type { ReportLoader } from './http/report-loader.ts'
import { registerScoreAgentRoutes, type ChangeModel } from './http/score-agents.ts'
import { registerAgentEngineRoutes } from './http/agent-engine.ts'
import { registerHermesCopyRoutes } from './http/hermes-copy.ts'
import { registerLinuxDesktopRoutes } from './http/linux-desktop.ts'
import { registerSandboxStatusRoute } from './http/sandbox-status.ts'
import { registerSharedBrowserRoutes } from './http/shared-browser.ts'
import { registerScreenRoutes } from './http/screens.ts'
import { registerSettingsRoutes } from './http/settings.ts'
import { registerTaskRoutes } from './http/tasks.ts'
import { registerThemeRoutes } from './http/themes.ts'
import { registerWorkspaceRoutes } from './http/workspace.ts'
import { workspaceBase } from './workspace/base.ts'
import { rootPolicyFor } from './workspace/root-policy.ts'

export interface DataRouteDeps {
  app: FastifyInstance
  port: EnginePort
  db: ScoreDb | undefined
  ingest: Ingest | undefined
  config: Config
  clock: (() => number) | undefined
  mediaStore: MediaStore | undefined
  knowledge: KnowledgeVault | undefined
  workspaces: AgentWorkspaces
  ownsHome: boolean
  score: ScoreParts | undefined
  desks: ServerDesks | undefined
  /** Told after an agent is gone, with the goals that ended with it. */
  removed: (agentId: string, goals: string[]) => void
  coding: CodingRuntime | undefined
  hermesCopy: HermesSource | undefined
  getSecurityPassword: () => SecurityPassword | undefined
}

/** What a linked phone asks for too, by the page's own functions (decision 235). */
export interface DataRoutes {
  report: ReportLoader['load']
  /** Undefined without Score's own runtime. */
  changeModel: ChangeModel | undefined
}

export function registerDataRoutes({
  app,
  port,
  db,
  ingest,
  config,
  clock,
  mediaStore,
  knowledge,
  workspaces,
  ownsHome,
  score,
  desks,
  removed,
  coding,
  hermesCopy,
  getSecurityPassword,
}: DataRouteDeps): DataRoutes {
  let changeModel: ChangeModel | undefined
  registerTaskRoutes(app, port, ingest, db, clock)
  const report = registerReportRoutes(app, port, db, clock)
  registerAgentRoutes(app, port, ingest, db, clock)
  if (db && ingest)
    registerProfileRoutes(app, {
      db,
      ingest,
      port,
      config,
      ...(clock ? { clock } : {}),
    })
  if (score && db && ingest) {
    const { sandboxes, endScreen } = score.tools
    changeModel = registerScoreAgentRoutes(app, {
      ...{ db, ingest, port, clock, endScreen, onRemoved: removed },
      security: getSecurityPassword,
      policy: rootPolicyFor(config, db),
      workspaceBase: () => workspaceBase(config, db).base,
      localOffer: sandboxes.localOffer,
      noDesktop: sandboxes.noDesktop,
    })
    const engineDeps = {
      ...{ db, ingest, port, clock, endScreen, security: getSecurityPassword },
      policy: rootPolicyFor(config, db),
      workspaceBase: () => workspaceBase(config, db).base,
    }
    registerAgentEngineRoutes(app, engineDeps)
    if (hermesCopy)
      registerHermesCopyRoutes(app, {
        ...engineDeps,
        source: hermesCopy,
        ...(knowledge && { landNotes: () => knowledge.moveRows() }),
        hasKey: (row) => row.local || score.keys.describe(row).key !== null,
        async codexModels() {
          // The one coding program an agent can move to.
          const targets: readonly string[] = HermesCopyTargetSchema.options
          const program = targets.find(isCodingRuntime)
          const known = program && (await coding?.models(program))
          return known && known.source !== 'none' ? known.models.map(({ id }) => id) : null
        },
      })
    registerSandboxStatusRoute(app, sandboxes.status)
    if (desks) registerScreenRoutes(app, { db, port, desks })
    if (desks)
      registerSharedBrowserRoutes(app, {
        ...{ db, ingest, port, desks, clock, security: getSecurityPassword },
        facts: () => ({
          ...{ codexConfined: false, confinedScoreLocal: sandboxes.localOffer(false).ready },
        }),
      })
    registerPriceRoutes(app, { db, job: score.priceJob, ...(clock ? { clock } : {}) })
  }
  if (desks && db && ingest)
    registerLinuxDesktopRoutes(app, {
      ...{ driver: desks.driver, security: getSecurityPassword },
      desktops: desktopsOff({
        ...{ db, ingest, port, desks, coding, endScreen: score?.tools.endScreen },
        onError: (error) => app.log.error({ err: error }, 'A desktop couldn’t be turned off'),
      }),
    })
  registerAgentTabRoutes(app, port, ingest, db, clock, knowledge)
  registerRunsOnRoutes(app, port, db, clock)
  registerWorkspaceRoutes(app, port, config, undefined, workspaces)
  if (knowledge) {
    registerKnowledgeRoutes(
      app,
      knowledge,
      mediaStore,
      new ZipStaging(join(config.home, 'knowledge-staging'), clock, undefined, ownsHome),
    )
    registerMemoryNoteRoutes(app, knowledge)
    if (db) registerKnowledgeAgentRoutes(app, new KnowledgeAgentApi(knowledge, db, clock))
  }
  if (db)
    registerMcpAccessRoutes(app, {
      access: new McpAccessStore(db, clock),
      bridgePort: config.remote?.bridgePort,
      db,
      port,
    })
  registerRoutineRoutes(app, port, db, clock)
  registerSettingsRoutes(app, port, db, clock, getSecurityPassword)
  if (db)
    registerThemeRoutes(app, {
      db,
      home: config.home,
      ...(ingest ? { ingest } : {}),
      ...(clock ? { clock } : {}),
    })
  registerCurrencyRoutes(app, db)
  registerRulesRoutes(app, port, ingest, db, clock)
  return { report, changeModel }
}
