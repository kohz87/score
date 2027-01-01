import type { SecureContextOptions, TlsOptions } from 'node:tls'
import type { FastifyInstance, FastifyServerOptions } from 'fastify'
import type { SystemStatus } from '@score/contract'
import type { Config } from './config.ts'
import type { SecurityPassword } from './auth/security-password.ts'
import type { ApprovalOutbox } from './domain/approval-outbox.ts'
import type { CodingRuntime } from './runtimes/coding/service.ts'
import type { ScoreParts } from './start-server-score.ts'
import type { ServerApps } from './start-server-apps.ts'
import type { CodeOptions, ServerCode } from './start-server-code.ts'
import type { ServerDesks } from './start-server-desks.ts'
import type { ScoreWork } from './start-server-work.ts'
import type { KnowledgeVault } from './knowledge/vault.ts'
import type { MediaStore } from './media/store.ts'
import type { PinnedDeps } from './net/pinned-client.ts'
import type { GoalServices } from './domain/goals/seam.ts'
import type { GoalPlace } from './domain/goals/work/place.ts'
import type { RunningGoals } from './domain/goals/work/runner.ts'
import type { LookingRunner } from './domain/looking/runner.ts'
import type { TellPhone } from './domain/telling/phone.ts'
import type { TelegramService } from './telegram/service.ts'
import type { NetworkDoor } from './network-door/door.ts'
import type { Door } from './phone/door.ts'
import type { TerminalOptions } from './http/terminal.ts'
import type { TerminalManager } from './terminal/manager.ts'
import type { WebAssets } from './http/web-assets.ts'
import type { SessionStore } from './auth/session-store.ts'
import type { UpdateFetcher } from './domain/about.ts'
import type { Boards } from './domain/boards/boards.ts'
import type { StreamRouteOptions } from './http/stream.ts'
import type { ScoreDb } from './db/index.ts'
import type { Ingest } from './hub/ingest.ts'
import type { Orchestrator } from './domain/orchestration/executor.ts'
import type { PairingService } from './auth/pairing.ts'
import type { HermesSource } from './domain/hermes-copy/types.ts'
import type { BridgeDeps, HermesPort } from './hermes/index.ts'

declare module 'fastify' {
  interface FastifyInstance {
    pairing: PairingService
    // Present when the app has a database; Watch frame capture stores screenshots with media.store().
    media?: MediaStore
    // Present when the app has a database. Resolves to the number of held tasks that still need another attempt.
    recoverTaskHolds?: () => Promise<number>
    recoverPlanStarts?: () => Promise<number>
    // Test aid, present when the app has a database: resolves once no queued turn is being started.
    turnsIdle?: () => Promise<void>
    // Present when the app has a database: sends the turns that wait. Nobody waits for it.
    dispatchTurns?: () => void
    // Present with an orchestrator: one look at what repeats, and at how its runs ended (RT.R5-7).
    /** `stopped`: asked before each thing it starts. */
    repeating?: Record<'tick' | 'settle', (stopped?: () => boolean) => Promise<void>>
    /** Present when the server has Code (RT.U4-9): what starts, tidies and ends it. */
    code?: ServerCode
    /** Present when the server can work on goals. A stopping server ends it first; the app ends it too. */
    goals?: Pick<RunningGoals, 'close'>
    /** Present when the server owns its home (RT.U5-2). It works from `start` on; the app ends it. */
    telegram?: TelegramService
    /** Present when the server owns its home (decision 232): the door for linked phones. The app shuts it. */
    phoneDoor?: Door
    tellPhone?: TellPhone
    /** Present with Score's own agents (RT.U5-1): asked by the timer of what repeats; the app ends it. */
    looking?: LookingRunner
    // Present only when the web terminal is on (SCORE_TERMINAL=1) and its native module loaded.
    terminals?: TerminalManager
  }
}

export interface BuildAppOptions {
  config: Config
  logger?: FastifyServerOptions['logger']
  clock?: () => number
  sessionStore?: SessionStore
  db?: ScoreDb
  ingest?: Ingest
  getEpoch?: () => string
  port?: HermesPort
  getSystemStatus?: () => SystemStatus
  /** The update check's network call; tests inject one so they never reach GitHub. */
  updateFetcher?: UpdateFetcher
  streamOptions?: Pick<StreamRouteOptions, 'heartbeatMs' | 'fanoutOptions'>
  bridge?: BridgeDeps
  outbox?: ApprovalOutbox
  media?: MediaStore
  /** The knowledge vault (started by the caller); without it the Knowledge routes are not served. */
  knowledge?: KnowledgeVault
  /** The same object that the tools of agents have (RT.U2); without it the routes of boards are not served. */
  boards?: Boards
  /** Apps and what they may ask (RT.U3); without it their routes are not served. */
  apps?: Pick<ServerApps, 'store' | 'asker'>
  /** Long work (decision 240): what runs goals and drafts them. Without it the card is there and can't be started. */
  goals?: GoalServices | undefined
  /** Where goals are worked on (decision 241). Absent: in the copies of Code; fake mode has none, and then no goal can start. */
  goalPlace?: ((db: ScoreDb) => GoalPlace) | undefined
  /** Code (RT.U4): where a person's commands and Git run; without it its routes are not served. */
  code?: CodeOptions
  /** TLS options for the browser listener; `SNICallback` serves named certificates (tls-names.ts). */
  https?: SecureContextOptions & Pick<TlsOptions, 'SNICallback'>
  webAssets?: WebAssets
  /** The network door (decision 280): at which addresses it is open now. */
  networkDoor?: Pick<NetworkDoor, 'origins'> | undefined
  /** Pairing-management password; defaults to one stored in the Score home when there is a database (a real server). */
  security?: SecurityPassword
  /** Coding agents (PLAN 7.2): Claude Code / Codex CLI as team members; without it there are none. */
  coding?: CodingRuntime
  /** Score's own agents (RT.R2); without it their routes, the providers' and the prices' are not served. */
  score?: ScoreParts
  /** Fake mode's own Telegram (RT.U5-2): its network, and the routes that play the person at the other end. */
  madeUpTelegram?: { net: PinnedDeps; join(this: void, app: FastifyInstance): void } | undefined
  /** The screens of Score's agents (RT.R6-8); without them the shared browser can't be turned on. */
  desks?: ServerDesks
  /** Score's tasks and repeating jobs; the server that made it keeps the time. Without it the app has a tick of its own. */
  work?: Pick<ScoreWork, 'wake'>
  /** What the copy may know of Hermes (RT.R7); without it nobody can be moved from there or left there. */
  hermesCopy?: HermesSource
  /** The orchestration executor (PLAN 7.5a); without it the orchestration routes are not served. */
  orchestrator?: Orchestrator
  /** Test hooks for the web terminal: a stand-in PTY, a launch description, limits (the origins come from config). */
  terminal?: Pick<TerminalOptions, 'spawn' | 'launch' | 'limits' | 'clock' | 'isSecure'>
}
