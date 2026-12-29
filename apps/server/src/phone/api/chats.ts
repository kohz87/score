import {
  AppAddRequestSchema,
  AppChatsSchema,
  AppMessagesQuerySchema,
  AppMessagesSchema,
  AppReadRequestSchema,
  AppSendRequestSchema,
  AppSentSchema,
} from '@score/contract'
import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { STRANGERS_SAID } from '../../domain/connector-sign-in/strangers.ts'
import {
  decodeMessageCursor,
  markRoomRead,
  messageFromRow,
  messagePage,
  readAllRooms,
  readRoom,
} from '../../domain/rooms.ts'
import { answerOf } from '../../domain/goals/work/answer.ts'
import { messageSeen } from '../../domain/work-status/lists.ts'
import { directChat } from '../../domain/work/direct-chat.ts'
import { HttpError } from '../../errors.ts'
import type { DomainEventDraft } from '../../hub/ingest.ts'
import { snapshot } from '../../hub/snapshot.ts'
import { broughtFiles } from '../store.ts'
import { refusedCommand } from './commands.ts'
import { asked, phoneIn, stillAllowed, type Part } from './context.ts'
import { isChatShown } from './shown-chats.ts'
import { screenOfMessage } from './screens-view.ts'
import { Sends } from './sends.ts'
import { chatView, messageView } from './views.ts'

export const ChatParams = z.object({ chatId: z.string().min(1).max(256) })
export const MessageParams = ChatParams.extend({ messageId: z.string().min(1).max(200) })

export function readMessage(sqlite: DatabaseSync, at: z.infer<typeof MessageParams>) {
  const row = sqlite
    .prepare(
      `SELECT * FROM messages WHERE id = ? AND room_id = ? AND deleted_at IS NULL
       AND (job_id IS NULL OR job_id IN (SELECT id FROM jobs WHERE deleted_at IS NULL))`,
    )
    .get(at.messageId, at.chatId)
  if (row === undefined) throw new HttpError(404, 'not_found', 'Couldn’t find that message.')
  return messageFromRow(row)
}
const teamRooms = (sqlite: DatabaseSync, now: string) =>
  sqlite
    .prepare("SELECT id FROM rooms WHERE role = 'team' ORDER BY team_everyone DESC, name, id")
    .all()
    .map((row) => readRoom(sqlite, String(row['id']), now))

export const chatRoutes: Part = (app, deps) => {
  const { db, ingest, clock } = deps
  const sends = new Sends(db)

  app.get('/chats', async () => {
    const listed = (await deps.agents()).map(({ id }) => id)
    const isMissing = (sqlite: DatabaseSync) => (id: string) =>
      !sqlite.prepare("SELECT 1 FROM rooms WHERE kind = 'direct' AND lead_agent_id = ?").get(id)
    // The chat of a new agent is made when somebody first looks for it, as on Score's pages.
    if (db.read((sqlite) => listed.some(isMissing(sqlite))))
      await ingest.submit({
        ...{ source: 'rooms', identity: randomUUID() },
        apply({ sqlite, now }) {
          const drafts: DomainEventDraft[] = []
          for (const id of listed.filter(isMissing(sqlite))) directChat(sqlite, id, now, drafts)
          return drafts
        },
      })
    const { asOfSeq, data } = snapshot(db, (sqlite) => {
      const now = new Date(clock()).toISOString()
      return [...teamRooms(sqlite, now), ...readAllRooms(sqlite, now)]
        .filter(({ id }) => isChatShown(sqlite, id))
        .map((room) => chatView(sqlite, room))
    })
    return AppChatsSchema.parse({ asOfSeq, items: data })
  })

  app.get('/chats/:chatId/messages', (request) => {
    const { chatId } = asked(ChatParams, request.params)
    const { before, limit, topic } = asked(AppMessagesQuerySchema, request.query)
    const { asOfSeq, data } = snapshot(db, (sqlite) => {
      const from = before === undefined ? undefined : decodeMessageCursor(sqlite, before, chatId)
      const { items, nextCursor } = messagePage(
        sqlite,
        chatId,
        limit,
        from,
        topic,
        topic === undefined,
      )
      const shown = { ...deps, answerOf: (id: string) => answerOf(sqlite, id)?.text ?? null }
      return {
        nextCursor,
        items: items.map((one) => {
          const screen = one.streaming ? screenOfMessage(sqlite, one.id) : undefined
          return { ...messageView(one, shown), ...(screen ? { screen } : {}) }
        }),
      }
    })
    return AppMessagesSchema.parse({
      ...{
        asOfSeq,
        items: data.items,
        before: data.nextCursor,
      },
    })
  })
  // Only what the phone says was on its screen. Reading a page marks nothing.
  app.post('/chats/:chatId/read', async (request, reply) => {
    const still = stillAllowed(request)
    const { chatId } = asked(ChatParams, request.params)
    const { messageId } = asked(AppReadRequestSchema, request.body)
    await ingest.submit({
      ...{ source: 'rooms', identity: randomUUID() },
      apply({ sqlite, now }) {
        still(sqlite)
        const message = readMessage(sqlite, { chatId, messageId })
        return [
          ...markRoomRead(sqlite, chatId, now, message),
          ...messageSeen(sqlite, chatId, message.jobId ?? null, now),
        ]
      },
    })
    return reply.code(204).send()
  })

  app.post('/chats/:chatId/messages', async (request) => {
    const { chatId } = asked(ChatParams, request.params)
    const { key, text, files, topicId, home, shared } = asked(AppSendRequestSchema, request.body)
    const elsewhere = refusedCommand(text)
    if (elsewhere !== null) throw new HttpError(403, 'only_in_score', elsewhere)
    const phone = phoneIn(request)
    const still = stillAllowed(request)
    const body = { chatId, text, files, topicId, home, shared }
    const sent = await sends.once({ phoneId: phone.id, key, body }, async (id, keep) => {
      const attachments = db.read((sqlite) => broughtFiles(sqlite, still(sqlite).id, files))
      const { message } = await deps.post(
        chatId,
        {
          ...{ text, attachments },
          ...(topicId ? { jobId: topicId } : {}),
          ...(home ? { home } : {}),
        },
        {
          // Typed on this phone, so it can ask an agent to write to them (decision 231).
          ...{ id, still, typed: {}, phone: true },
          // Files alone are words of others too, and stand below this.
          ...(shared ? { strangers: [STRANGERS_SAID, shared.text].filter((one) => one.trim()).join('\n\n') } : {}), // prettier-ignore
          also(sqlite, message, now) {
            still(sqlite)
            keep(sqlite, id, now)
          },
        },
      )
      return { id: message!.id }
    })
    return AppSentSchema.parse(sent)
  })
  app.post('/chats/:chatId/messages/:messageId/add', async (request, reply) => {
    const { chatId: roomId, messageId } = asked(MessageParams, request.params)
    const { agentId } = asked(AppAddRequestSchema, request.body)
    await deps.add({ roomId, messageId, agentId }, stillAllowed(request))
    return reply.code(204).send()
  })
  app.post('/chats/:chatId/messages/:messageId/stop', async (request, reply) => {
    const { chatId, messageId } = asked(MessageParams, request.params)
    await deps.stop(chatId, messageId, stillAllowed(request))
    return reply.code(204).send()
  })
}
