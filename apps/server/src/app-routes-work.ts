import type { FastifyInstance } from 'fastify'
import type { Config } from './config.ts'
import type { ScoreDb } from './db/index.ts'
import type { Ingest } from './hub/ingest.ts'
import { rootPolicyFor } from './workspace/root-policy.ts'
import type { EnginePort } from './engines/registry.ts'
import type { BridgeDeps } from './hermes/index.ts'
import type { Orchestrator } from './domain/orchestration/executor.ts'
import type { ScoreWork } from './start-server-work.ts'
import type { SecurityPassword } from './auth/security-password.ts'
import type { TaskHolds } from './http/task-holds.ts'
import type { BriefControl } from './http/brief-control.ts'
import { createPlanStarter } from './http/plan-start.ts'
import { registerAgentContextRoutes } from './http/agent-context.ts'
import { registerAgentHistoryRoutes } from './http/agent-history.ts'
import { registerAgentPauseRoutes, type AgentPause } from './http/agent-pause.ts'
import { registerAttemptRoutes } from './http/attempts.ts'
import { registerBriefRoutes } from './http/briefs.ts'
import { registerNowRoutes } from './http/now.ts'
import { registerOrchestrationRoutes } from './http/orchestrations.ts'
import { registerTeamPauseRoutes, type TeamPause } from './http/team-pause.ts'
import { registerWatchRoutes } from './http/watch.ts'
import { registerWorkflowRoutes } from './http/workflows.ts'
import { registerRepeatingRoutes } from './http/repeating.ts'

export interface WorkRouteDeps {
  app: FastifyInstance
  port: EnginePort
  db: ScoreDb | undefined
  ingest: Ingest | undefined
  config: Config
  clock: (() => number) | undefined
  bridge: BridgeDeps | undefined
  orchestrator: Orchestrator | undefined
  holds: TaskHolds
  control: BriefControl
  dispatch: () => void
  /** The end of a pause (`app-routes-collaboration.ts`). */
  resumed: () => void
  work: Pick<ScoreWork, 'wake'> | undefined
  getSecurityPassword: () => SecurityPassword | undefined
}

/** Pause and Resume, for the phones too (decision 235). */
export interface Pauses {
  pauseAgent: AgentPause
  pauseAll: TeamPause
}

export function registerWorkRoutes({
  app,
  port,
  db,
  ingest,
  config,
  clock,
  bridge,
  orchestrator,
  holds,
  control,
  dispatch,
  resumed,
  work,
  getSecurityPassword,
}: WorkRouteDeps): Pauses | undefined {
  if (!db || !ingest) return undefined
  const plans = createPlanStarter({ port, db, ingest })
  app.decorate('recoverPlanStarts', () => plans.recover())
  registerBriefRoutes(app, {
    db,
    plans,
    ...(clock ? { clock } : {}),
  })
  if (orchestrator) {
    registerOrchestrationRoutes(app, {
      orchestrator,
      db,
      port,
      ...(clock ? { clock } : {}),
      // 3.13: a job with a check runs a command on this computer: the folder is checked and a fresh second factor asked.
      checkPolicy: rootPolicyFor(config, db),
      hostEnrolled: () => getSecurityPassword()?.hostIssued() ?? false,
    })
    registerWorkflowRoutes(app, {
      orchestrator,
      db,
      port,
      ...(ingest ? { ingest } : {}),
      ...(clock ? { clock } : {}),
    })
    // Decision 183: recipe schedules Score runs, and repeating jobs' results posted into their chats.
    const repeating = registerRepeatingRoutes(app, {
      ...{ orchestrator, db, ingest, port, dispatch },
      ...(clock ? { clock } : {}),
      // A server's tick comes last in its start (`start-server-work.ts`).
      ...(work ? { every: null } : {}),
    })
    app.decorate('repeating', repeating)
  }
  const pauseAll = registerTeamPauseRoutes(app, {
    db,
    ingest,
    control,
    holds,
    dispatch: resumed,
    ...(orchestrator ? { orchestrator } : {}),
    ...(clock ? { clock } : {}),
  })
  registerWatchRoutes(app, { port, db, ingest })
  registerAgentHistoryRoutes(app, { port, db })
  registerAttemptRoutes(app, { db })
  registerAgentContextRoutes(app, { port, db })
  const pauseAgent = registerAgentPauseRoutes(app, {
    db,
    ingest,
    port,
    holds,
    dispatch: resumed,
    ...(orchestrator ? { orchestrator } : {}),
    ...(clock ? { clock } : {}),
  })
  registerNowRoutes(app, {
    port,
    db,
    ingest,
    disabled: () => bridge?.getCompatibility().disabled ?? port.status().compatibility.disabled,
    ...(clock ? { clock } : {}),
  })
  return { pauseAgent, pauseAll }
}
