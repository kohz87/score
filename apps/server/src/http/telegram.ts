import {
  DeleteModelKeyRequestSchema,
  LinkTelegramRequestSchema,
  PutModelKeyRequestSchema,
  PutTelegramRequestSchema,
  TelegramApprovalsRequestSchema,
  TelegramCodeSchema,
  TelegramSettingSchema,
  type TelegramSetting,
} from '@score/contract'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { humanGuard } from '../auth/human.ts'
import type { ScoreDb } from '../db/index.ts'
import { HttpError } from '../errors.ts'
import type { PinnedDeps } from '../net/pinned-client.ts'
import { isBotToken, TelegramError, telegramAt, TELEGRAM_KEY_AT } from '../telegram/api.ts'
import { askedOf, codeOf, confirmLink, newCode, unlink } from '../telegram/link.ts'
import type { TelegramService } from '../telegram/service.ts'
import {
  botOf,
  clearAsked,
  forgetBot,
  queued,
  saveBot,
  setRoom,
  setSend,
  setTrouble,
} from '../telegram/store.ts'
import { setAgentsWrite, setWriter, writersOf } from '../telegram/tells.ts'
import { switchApprovals } from '../telegram/waiting.ts'
import { chatsOf, goesTo } from '../telegram/where.ts'
import { requestIdempotency } from './idempotency.ts'
import { assertKey, keyDoor, type KeyDoorDeps } from './key-door.ts'

const ROOT = '/api/settings/telegram'
/** For the questions a person waits for. */
const ASK_MS = 20_000

/**
 * The card "Telegram" (RT.U5-2 g): only a paired browser reads or changes the connection; there is no tool, no hook and no app
 * question for it. The token, the link and answering approvals take the security password.
 */
export function registerTelegramRoutes(
  app: FastifyInstance,
  deps: KeyDoorDeps & {
    db: ScoreDb
    service: TelegramService
    net: PinnedDeps | undefined
    clock: () => number
  },
): void {
  const { db, keys, service, net, clock } = deps
  const door = keyDoor(deps)
  const now = () => new Date(clock()).toISOString()
  const onRequest = async (_: FastifyRequest, reply: FastifyReply) => {
    reply.header('Cache-Control', 'no-store')
  }
  const paired = humanGuard(app.pairing)
  // A token, the password or the code is in some of these: no receipt may keep or confirm one.
  const receipts = requestIdempotency(db, clock, undefined, { secretBody: true })
  const mutation = {
    onRequest,
    preHandler: [paired, receipts.preHandler],
    onSend: receipts.onSend,
  }

  const setting = (): TelegramSetting =>
    db.read((sqlite) => {
      const bot = botOf(sqlite)
      const at = clock()
      const key = bot && keys.describe({ ...TELEGRAM_KEY_AT, keySealed: bot.keySealed }).key
      return TelegramSettingSchema.parse({
        bot: bot && { username: bot.username, name: bot.name },
        last4: key?.last4 ?? null,
        keyLost: bot !== null && !key,
        trouble: bot?.trouble ?? (bot && service.unreached() ? 'unreached' : null),
        person: bot?.person ?? null,
        asks: bot && !bot.person ? askedNow(askedOf(bot, at)) : null,
        codeUntil: (bot && codeOf(bot, at)?.until) ?? null,
        bareStart: bot !== null && codeOf(bot, at) !== null && bot.bareStart,
        roomId: bot?.roomId ?? null,
        goesTo: bot && goesTo(sqlite, bot),
        chats: bot ? chatsOf(sqlite) : [],
        ...{ send: bot?.send ?? 'answers', approvals: bot?.approvals ?? false },
        ...{ agentsWrite: bot?.agentsWrite ?? true, writers: bot ? writersOf(sqlite) : [] },
        ...{ strangers: bot?.strangers ?? 0, queued: bot ? queued(sqlite) : 0 },
      })
    })
  const connected = () => {
    const bot = db.read(botOf)
    if (!bot) throw new HttpError(409, 'conflict', 'Connect a bot first.')
    return bot
  }

  app.get(ROOT, { onRequest, preHandler: paired }, setting)
  app.put(ROOT, mutation, async (request) => {
    const { roomId, send, agentsWrite, writer } = PutTelegramRequestSchema.parse(request.body)
    connected()
    db.tx((sqlite) => {
      if (roomId && !chatsOf(sqlite).some((chat) => chat.roomId === roomId))
        throw new HttpError(404, 'not_found', 'Couldn’t find that chat.')
      if (roomId !== undefined) setRoom(sqlite, roomId)
      if (send) setSend(sqlite, send, now())
      if (agentsWrite !== undefined) setAgentsWrite(sqlite, agentsWrite)
      if (writer) setWriter(sqlite, writer)
    })
    service.changed()
    return setting()
  })

  app.put(`${ROOT}/key`, mutation, async (request) => {
    const { key, password, acceptReaders } = PutModelKeyRequestSchema.parse(request.body)
    await door.verifyPassword(request, password)
    assertKey(key, [])
    if (!isBotToken(key))
      throw new HttpError(
        400,
        'bad_request',
        'This isn’t a bot’s token. @BotFather gives one that looks like 123456789:ABC…',
      )
    const { me, webhook } = await asked(async (signal) => {
      const telegram = telegramAt(key, net)
      return { me: await telegram.me(signal), webhook: await telegram.hasWebhook(signal) }
    })
    await door.assertAccepted(request, acceptReaders)
    const { sealed } = door.sealed(request, TELEGRAM_KEY_AT, key)
    db.tx((sqlite) => saveBot(sqlite, me, { sealed, webhook, now: now() }))
    service.changed()
    return setting()
  })
  app.delete(ROOT, mutation, async (request) => {
    const { password } = DeleteModelKeyRequestSchema.parse(request.body)
    await door.verifyPassword(request, password)
    db.tx(forgetBot)
    service.changed()
    return setting()
  })
  /** Try again after Score has stopped. */
  app.post(`${ROOT}/again`, mutation, async () => {
    connected()
    db.tx((sqlite) => setTrouble(sqlite, null))
    service.changed()
    return setting()
  })

  // Without a receipt: it would hold the code. Asked for twice, the first code just ends.
  app.post(`${ROOT}/link`, { onRequest, preHandler: paired }, async () => {
    const { username } = connected()
    const { code, until } = db.tx((sqlite) => newCode(sqlite, clock()))
    service.changed()
    return TelegramCodeSchema.parse({
      ...{ url: `https://t.me/${username}?start=${code}`, code, until },
    })
  })
  app.post(`${ROOT}/link/confirm`, mutation, async (request) => {
    const { userId, password } = LinkTelegramRequestSchema.parse(request.body)
    await door.verifyPassword(request, password)
    // What they wrote before this yes is taken first, as a stranger's.
    await asked(() => service.drain(), REFUSED_NOW)
    db.tx((sqlite) => confirmLink(sqlite, userId, clock()))
    service.changed()
    return setting()
  })
  /** Not them, or no code any more. */
  app.delete(`${ROOT}/link/asked`, mutation, async () => {
    db.tx(clearAsked)
    service.changed()
    return setting()
  })
  app.delete(`${ROOT}/link`, mutation, async () => {
    db.tx(unlink)
    service.changed()
    return setting()
  })

  app.put(`${ROOT}/approvals`, mutation, async (request) => {
    const body = TelegramApprovalsRequestSchema.parse(request.body)
    if (body.on) await door.verifyPassword(request, body.password)
    if (body.on && !connected().person)
      throw new HttpError(409, 'conflict', 'Link your Telegram account first.')
    db.tx((sqlite) => switchApprovals(sqlite, body.on, now()))
    service.changed()
    return setting()
  })
}

const askedNow = (asked: { id: number; name: string } | null) =>
  asked && { id: asked.id, name: asked.name }

/** For a token that worked before. Telegram doesn't promise which of the two its numbers mean. */
const REFUSED_NOW =
  'Telegram refuses what Score asks. Either another program reads this bot’s messages too, or the token isn’t valid any more.'
/** What Telegram's answers mean for the person who waits for one. Its own words are not repeated. */
async function asked<T>(
  ask: (signal: AbortSignal) => Promise<T>,
  refused = 'Telegram refuses this token. Copy it again from @BotFather.',
): Promise<T> {
  try {
    return await ask(AbortSignal.timeout(ASK_MS))
  } catch (error) {
    if (error instanceof HttpError) throw error
    if (error instanceof TelegramError && error.kind === 'refused')
      throw new HttpError(422, 'refused', refused)
    throw new HttpError(503, 'unreached', 'Telegram can’t be reached now. Try again in a moment.')
  }
}
