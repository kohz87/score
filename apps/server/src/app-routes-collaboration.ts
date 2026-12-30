import type { FastifyInstance } from 'fastify'
import type { BuildAppOptions } from './app-options.ts'
import type { Config } from './config.ts'
import type { ScoreDb } from './db/index.ts'
import type { Ingest } from './hub/ingest.ts'
import type { EnginePort } from './engines/registry.ts'
import type { BridgeDeps } from './hermes/index.ts'
import type { KnowledgeVault } from './knowledge/vault.ts'
import type { MediaStore } from './media/store.ts'
import type { AgentWorkspaces } from './workspace/agent-workspace.ts'
import { homeSealer } from './auth/sealing.ts'
import { humanGuard } from './auth/human.ts'
import { serverOrigin } from './config.ts'
import type { Boards } from './domain/boards/boards.ts'
import { registerAppAskRoutes } from './http/app-ask.ts'
import { registerAppRoutes } from './http/apps.ts'
import { registerBoardRoutes } from './http/boards.ts'
import { createBriefControl, type BriefControl } from './http/brief-control.ts'
import { createTaskHolds, type TaskHolds } from './http/task-holds.ts'
import { registerConversationRoutes } from './http/conversations.ts'
import type { SecurityPassword } from './auth/security-password.ts'
import { registerGoalWorkRoutes } from './http/goal-work.ts'
import { registerGoalRoutes } from './http/goals.ts'
import { registerHomeRoutes } from './http/home.ts'
import { registerOneJobRoutes } from './http/one-job.ts'
import { registerOutsideSessionRoutes } from './http/outside-sessions.ts'
import { registerRoomRoutes } from './http/rooms.ts'
import { filesInPlace } from './http/rooms/files-in-place.ts'
import type { RoomRouteDeps } from './http/rooms/context.ts'
import { registerTriggerRoutes } from './http/triggers.ts'
import { registerWorkspacesRoutes } from './http/workspaces.ts'
import { setRoomCompatibility } from './domain/rooms.ts'
import { teamPausedAt } from './domain/team-pause.ts'
import type { HoldOwner } from './domain/holds.ts'
import type { Orchestrator } from './domain/orchestration/executor.ts'
import type { CodingRuntime } from './runtimes/coding/service.ts'
import { buildServerCode } from './start-server-code.ts'
import { buildServerGoals } from './start-server-goals.ts'
import type { ScoreWork } from './start-server-work.ts'

export interface CollaborationRouteDeps {
  app: FastifyInstance
  port: EnginePort
  db: ScoreDb | undefined
  ingest: Ingest | undefined
  config: Config
  clock: (() => number) | undefined
  mediaStore: MediaStore | undefined
  workspaces: AgentWorkspaces
  knowledge: KnowledgeVault | undefined
  boards: Boards | undefined
  apps: BuildAppOptions['apps']
  code: BuildAppOptions['code']
  goals: BuildAppOptions['goals']
  goalPlace: BuildAppOptions['goalPlace']
  coding: CodingRuntime | undefined
  ownsHome: boolean
  orchestrator: Orchestrator | undefined
  bridge: BridgeDeps | undefined
  work: Pick<ScoreWork, 'wake'> | undefined
  /** It is made after these routes. */
  getSecurityPassword: () => SecurityPassword | undefined
}

export interface CollaborationRoutes {
  dispatch: () => void
  /** For the end of a pause: also the tasks that waited for it start. */
  resumed: () => void
  holds: TaskHolds
  control: BriefControl
  ownerPaused: (owner: HoldOwner) => boolean
  /** What posts a message of the person, and stops a reply. */
  rooms: RoomRouteDeps
}

export function registerCollaborationRoutes({
  app,
  port,
  db,
  ingest,
  config,
  clock,
  mediaStore,
  workspaces,
  knowledge,
  boards,
  apps,
  code,
  goals,
  goalPlace,
  coding,
  ownsHome,
  orchestrator,
  bridge,
  work,
  getSecurityPassword,
}: CollaborationRouteDeps): CollaborationRoutes | undefined {
  if (!db || !ingest) return undefined
  setRoomCompatibility(
    () => bridge?.getCompatibility().disabled ?? port.status().compatibility.disabled,
  )
  const rooms = registerRoomRoutes(app, port, db, ingest, clock, mediaStore, workspaces, knowledge)
  const { routing } = rooms
  if (coding) coding.keepFiles = (turn) => filesInPlace({ db, ingest, clock, media: mediaStore, workspaces, log: app.log }, turn) // prettier-ignore
  const dispatch = () => routing.kick()
  const resumed = () => {
    dispatch()
    work?.wake()
  }
  app.decorate('turnsIdle', () => routing.idle())
  app.decorate('dispatchTurns', dispatch)
  // 3.28.0 (decision 164): Stop job and the queue of trigger calls waiting for a chat's one job.
  registerOneJobRoutes(app, {
    db,
    ingest,
    port,
    dispatch,
    ...(orchestrator ? { orchestrator } : {}),
    ...(clock ? { clock } : {}),
  })
  registerWorkspacesRoutes(app, { port, db, ingest, config, ...(clock ? { clock } : {}) })
  // PLAN 11.1d: webhook triggers. Their signing secrets are sealed with a key in Score's home, so only a server that
  // owns its home (never a test against a borrowed database) serves them.
  if (ownsHome) {
    const seal = homeSealer(config.home)
    const problem = seal.problem()
    if (problem !== null)
      app.log.error({ err: problem }, 'Saved secrets can’t be opened: sealing.key can’t be read')
    const guard = { preHandler: [humanGuard(app.pairing)] }
    registerTriggerRoutes(app, {
      db,
      ingest,
      seal,
      guard,
      origin: serverOrigin(config),
      redispatch: dispatch,
      ...(clock ? { clock } : {}),
    })
  }
  registerHomeRoutes(app, { db, ingest, security: getSecurityPassword })
  if (boards)
    registerBoardRoutes(app, {
      ...{ db, boards, agents: () => port.engines.listAgents() },
      ...(clock ? { clock } : {}),
    })
  if (apps) {
    registerAppRoutes(app, { db, apps: apps.store, ...(clock ? { clock } : {}) })
    registerAppAskRoutes(app, { asker: apps.asker })
  }
  // Its start and its clean-up touch files in Score's home and rows of a running server, so only one that owns its home has it.
  if (code && mediaStore && ownsHome) {
    const parts = { app, config, db, ingest, port, workspaces, media: mediaStore }
    app.decorate('code', buildServerCode({ ...parts, kick: dispatch, code }))
  }
  const place = goalPlace?.(db) ?? (config.mode === 'fake' ? undefined : app.code?.goals)
  const services = { ...goals }
  registerGoalRoutes(app, { db, ingest, place, services })
  const appRuns = (goalId: string) => coding?.screens?.appRuns(goalId) ?? false
  registerGoalWorkRoutes(app, { db, ingest, place, appRuns, services })
  if (place && coding) {
    const onError = (error: unknown) => app.log.error({ err: error }, 'A goal failed')
    const parts = { db, ingest, port, coding, place, services, onError }
    const running = buildServerGoals({ ...parts, clock: clock ?? Date.now, kick: dispatch })
    app.decorate('goals', running)
    app.addHook('onClose', () => running.close())
  }
  registerConversationRoutes(app, { db, ingest, port, ...(clock ? { clock } : {}) })
  registerOutsideSessionRoutes(app, { db, ingest, port })
  const holds = createTaskHolds({
    port,
    db,
    ingest,
    onInert: (owner, taskIds) =>
      app.log.warn(
        { owner, taskIds },
        'Pause release skipped holds that belong to another Kanban board lineage',
      ),
  })
  const control = createBriefControl({ port, db, ingest, holds, dispatch: resumed })
  // A crash between "pause recorded" and "task parked" (or "resumed" and "unparked") leaves holds behind. The
  // server runs this once the adapter has started, and again until nothing is left (Hermes may be unreachable).
  const ownerPaused = (owner: HoldOwner): boolean =>
    db.read((sqlite) => {
      if (owner.kind === 'team') return teamPausedAt(sqlite) !== null
      return (
        sqlite
          .prepare(
            owner.kind === 'brief'
              ? 'SELECT 1 FROM briefs WHERE id = ? AND paused_at IS NOT NULL'
              : 'SELECT 1 FROM agent_pauses WHERE agent_id = ?',
          )
          .get(owner.id) !== undefined
      )
    })
  app.decorate('recoverTaskHolds', () => holds.recover(ownerPaused))
  return { dispatch, resumed, holds, control, ownerPaused, rooms }
}
