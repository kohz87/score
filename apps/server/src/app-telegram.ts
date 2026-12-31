import type { FastifyInstance } from 'fastify'
import type { BuildAppOptions } from './app-options.ts'
import { commandOnPhone } from './app-phone-commands.ts'
import type { ApprovalOutbox } from './domain/approval-outbox.ts'
import { decideApproval } from './domain/approval-decision.ts'
import type { BriefPhone } from './domain/looking/phone.ts'
import type { ScoreDb } from './db/index.ts'
import type { Ingest } from './hub/ingest.ts'
import type { KeyDoorDeps } from './http/key-door.ts'
import type { RoomRouteDeps } from './http/rooms/context.ts'
import { postMessage } from './http/rooms/post-message.ts'
import { stopMessage } from './http/rooms/stop-message.ts'
import { registerTelegramRoutes } from './http/telegram.ts'
import type { MediaStore } from './media/store.ts'
import { PinnedError, type PinnedDeps } from './net/pinned-client.ts'
import type { ScoreParts } from './start-server-score.ts'
import type { TellPhone } from './domain/telling/phone.ts'
import { filesIn } from './telegram/answers.ts'
import { callsOnPhone, showsAll } from './telegram/approval-text.ts'
import { fileReader } from './telegram/files.ts'
import { putOutbox } from './telegram/outbox.ts'
import { asWritten, pieces } from './telegram/split.ts'
import { createTelegramService } from './telegram/service.ts'
import { botOf } from './telegram/store.ts'
import { assertMayTell, putTell } from './telegram/tells.ts'
import { foldersOf, type AgentWorkspaces } from './workspace/agent-workspace.ts'

/** All that the brief of the morning gets of the bot (RT.U5-1): plain text into the outbox, for a person who is linked. */
export const briefPhone: BriefPhone = {
  linked: (sqlite) => Boolean(botOf(sqlite)?.person),
  send(sqlite, origin, text, now) {
    for (const [n, piece] of pieces(text).entries()) {
      const body = { kind: 'text', text: piece, entities: asWritten(piece) } as const
      putOutbox(sqlite, { origin: n === 0 ? origin : `${origin}:${n + 1}`, body }, now)
    }
  },
}

/** All that the app for phones gets of it (decision 232): the same rules as Telegram's, but for commands (decision 274). */
export const shownElsewhere = (deps: { media: MediaStore; workspaces: AgentWorkspaces }) => ({
  ...{
    commandOnPhone,
    callsOnPhone,
    showsAll,
    filesIn,
    readFile: fileReader({ ...deps, projects: true }),
  },
})

const never = () => Promise.reject(new PinnedError('network'))
/** For fake mode without a made-up Telegram: the real address isn't even looked up. */
const NO_NETWORK: PinnedDeps = {
  ...{ ownAddresses: () => [], lookup: never, connect: never, secure: never },
}

/**
 * Joins the person's Telegram bot with the rest (RT.U5-2). It posts, stops and answers through the very functions that the
 * routes of the page use, so the same rules count there. Fake mode has a made-up Telegram and never the real address.
 */
export function registerTelegram(
  app: FastifyInstance,
  deps: {
    db: ScoreDb
    ingest: Ingest
    media: MediaStore
    workspaces: AgentWorkspaces
    score: Pick<ScoreParts, 'keys' | 'tools'>
    clock: () => number
    rooms: RoomRouteDeps
    outbox: ApprovalOutbox
    disabled: () => readonly string[]
    keyDoor: KeyDoorDeps
    fake: boolean
    madeUp: BuildAppOptions['madeUpTelegram']
  },
): void {
  const { db, ingest, media, workspaces, score, clock, rooms, outbox, disabled, keyDoor } = deps
  const net = deps.fake ? (deps.madeUp?.net ?? NO_NETWORK) : undefined
  const service = createTelegramService({
    ...{ db, ingest, media, clock, net, keys: score.keys },
    post: (roomId, body, from) =>
      postMessage({ ...rooms, screen: () => app.code?.screen, log: app.log }, roomId, body, from),
    stop: (roomId, messageId) => stopMessage(rooms, roomId, messageId),
    async decide(asked, also) {
      const answered = await decideApproval({ db, ingest, outbox, disabled, clock }, asked, also)
      const after = await outbox.settled(asked.approvalId)
      return after ?? answered
    },
    approvals: () => ({ disabled: disabled() }),
    readFile: fileReader({ media, workspaces, projects: false }),
    onError: (error) => app.log.error({ err: error }, 'Telegram failed'),
  })
  app.decorate('telegram', service)
  const phone: TellPhone = {
    ...{ assertMay: assertMayTell, put: putTell, settled: service.settled },
    foldersOf: (agentId) => foldersOf(workspaces, agentId),
  }
  // For Score's own agents, and on the app for the MCP server (`start-server.ts`).
  score.tools.connect({ phone })
  app.decorate('tellPhone', phone)
  app.addHook('preClose', async () => {
    await service.stop()
  })
  registerTelegramRoutes(app, { ...keyDoor, db, service, net, clock })
  if (deps.fake) deps.madeUp?.join(app)
}
