import type { FastifyInstance } from 'fastify'
import type { DatabaseSync } from 'node:sqlite'
import type { ApprovalOutbox } from './domain/approval-outbox.ts'
import { decideApproval } from './domain/approval-decision.ts'
import { homeSealer } from './auth/sealing.ts'
import type { ProviderKeys } from './auth/provider-keys.ts'
import type { SecurityPassword } from './auth/security-password.ts'
import { resolveJournalDir, type Config } from './config.ts'
import { legacyJournalScope } from './installation-identity.ts'
import { realHome } from './start-server-state.ts'
import type { ScoreDb } from './db/index.ts'
import type { AppUpdates } from './domain/app-updates/app-updates.ts'
import { filesBeside, namedForPhones } from './app-phone-files.ts'
import { modelsForPhones } from './app-phone-models.ts'
import { newestApp } from './app-phone-update.ts'
import { SHARED_DESK } from './desks/types.ts'
import { whyNoScreen } from './engines/own-screens.ts'
import { assertTakesTasks } from './engines/own-work.ts'
import type { EnginePort } from './engines/registry.ts'
import { HttpError } from './errors.ts'
import type { Ingest } from './hub/ingest.ts'
import { registerDeviceRoutes } from './http/devices.ts'
import type { AnswerQuestion } from './http/questions.ts'
import type { RoomRouteDeps } from './http/rooms/context.ts'
import { addMentioned } from './http/rooms/add-mentioned.ts'
import { postMessage } from './http/rooms/post-message.ts'
import { stopMessage } from './http/rooms/stop-message.ts'
import { newTask, openingFor } from './http/tasks.ts'
import type { MediaStore } from './media/store.ts'
import { DOOR_PORT, readSettings } from './network-door/settings.ts'
import { buildAppApi } from './phone/api/app.ts'
import type { AppApiDeps, ShownElsewhere } from './phone/api/context.ts'
import { allPages } from './phone/api/outside-memory.ts'
import { createDoor } from './phone/door.ts'
import type { ProviderFor } from './runtimes/score/types.ts'
import type { AgentWorkspaces } from './workspace/agent-workspace.ts'

/** Ports that a router must never send to this computer, whatever Score has them for now. */
const NEVER = [8740, 8741, 8750, 8795, DOOR_PORT]

/** The very check that a new task goes through, so a list of agents never offers one that is refused then. */
function whyNoTasks(sqlite: DatabaseSync, agentId: string): string | null {
  try {
    assertTakesTasks(sqlite, agentId)
    return null
  } catch (error) {
    if (error instanceof HttpError) return error.message
    throw error
  }
}

/**
 * Joins the door for linked phones with the rest (decision 232). It posts, stops and answers through the very functions that the
 * routes of the page use, so the same rules count there. The API is made when a person opens the door for the first time.
 */
export function registerPhones(
  app: FastifyInstance,
  deps: Pick<
    AppApiDeps,
    | 'clock'
    | 'getEpoch'
    | 'disabled'
    | 'programOf'
    | 'report'
    | 'pauseAgent'
    | 'pauseAll'
    | 'changeModel'
  > & {
    keys: Pick<ProviderKeys, 'describe'>
    provider: ProviderFor
    appUpdates: AppUpdates
    db: ScoreDb
    ingest: Ingest
    media: MediaStore
    workspaces: AgentWorkspaces
    knowledge: AppApiDeps['notes']
    shown: ShownElsewhere & Pick<AppApiDeps, 'readFile'>
    rooms: RoomRouteDeps
    outbox: ApprovalOutbox
    port: EnginePort
    answerQuestion: AnswerQuestion
    securityPassword: SecurityPassword
    config: Config
    fake: boolean
  },
): void {
  const { db, ingest, media, clock, rooms, outbox, disabled, port, config } = deps
  const onError = (error: unknown) => app.log.error({ err: error }, 'The door for phones failed')
  const apiDeps: AppApiDeps = {
    ...{ db, ingest, media, clock, disabled, onError, getEpoch: deps.getEpoch, ...deps.shown },
    ...{ programOf: deps.programOf, report: deps.report, changeModel: deps.changeModel },
    ...{ pauseAgent: deps.pauseAgent, pauseAll: deps.pauseAll },
    modelsFor: modelsForPhones({ db, clock, keys: deps.keys, provider: deps.provider }),
    guestOf: (socket) => door.guestOf(socket),
    unlink: (id, still) => door.unlink(id, still),
    drop: (id) => door.drop(id),
    agents: rooms.agents,
    post: (roomId, body, from) =>
      postMessage({ ...rooms, screen: () => app.code?.screen, log: app.log }, roomId, body, from),
    add: (at, still) => addMentioned({ ...rooms, log: app.log }, at, still),
    stop: (roomId, messageId, still) => stopMessage(rooms, roomId, messageId, still),
    stopRun: async (run) => port.engines.engineOfRun(run.runId, run.agentId).stopRun(run),
    async decide(asked, also) {
      const answered = await decideApproval({ db, ingest, outbox, disabled, clock }, asked, also)
      return (await outbox.settled(asked.approvalId)) ?? answered
    },
    answer: deps.answerQuestion,
    newTask: (req, key, still) => newTask(port, db, req, key, still),
    whyNoTasks,
    openingFor,
    filesBeside: filesBeside(deps),
    readNamed: namedForPhones(deps.workspaces),
    newestApp: newestApp(config.home, deps.appUpdates.forPhones),
    notes: deps.knowledge,
    outsideMemory: (id) =>
      allPages((cursor) => port.listMemory(id, cursor === null ? {} : { cursor })),
    actOnTask: (asked, still) => port.taskAction(asked, {}, still),
    screens: {
      has: (sqlite, id) => whyNoScreen(sqlite, id, port.engines.engineOf(id)) === null,
      status: async (id) => port.botScreenStatus(id),
      held: async (id) => (await port.botScreenHeld?.(id)) ?? false,
      sharedHeld: async () => (await port.desks?.botScreenHeld(SHARED_DESK)) ?? false,
      frame: async (id, size) => port.botScreenFrame(id, undefined, size),
    },
    editTask: (taskId, change, still) => port.patchTask(taskId, change, {}, still),
  }
  let api: Promise<FastifyInstance> | undefined
  const door = createDoor({
    ...{ db, clock, onError, sealer: homeSealer(config.home) },
    host: deps.fake ? '127.0.0.1' : '0.0.0.0',
    // Looked up each time: the network door's port can be changed while Score runs.
    get taken() {
      const bridge = config.remote ? [config.remote.bridgePort] : []
      const other = readSettings(config.home)
      return [config.port, ...bridge, ...NEVER, ...('port' in other ? [other.port] : [])]
    },
    api: async () => (await (api ??= buildAppApi(apiDeps))).server,
    outside: { dir: resolveJournalDir(config), scope: legacyJournalScope(realHome(config.home)) },
    // One line for an hour, and nothing in it that a stranger chose.
    onStrangers: (count, port) =>
      app.log.warn({ count, port }, 'Many connections without a known key at the door for phones'), // prettier-ignore
  })
  app.decorate('phoneDoor', door)
  app.addHook('preClose', async () => {
    await door.stop()
    await (await api?.catch(() => undefined))?.close()
  })
  const { appUpdates, securityPassword: security } = deps
  registerDeviceRoutes(app, { db, clock, door, security, appUpdates })
}
