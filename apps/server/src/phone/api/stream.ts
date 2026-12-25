import {
  AppStreamQuerySchema,
  type AppChangedSchema,
  type AppNotice,
  type StreamEvent,
} from '@score/contract'
import type { FastifyInstance } from 'fastify'
import type { DatabaseSync } from 'node:sqlite'
import type { z } from 'zod'
import { createFanout } from '../../hub/fanout.ts'
import type { DeepReadonly } from '../../hub/ingest.ts'
import { serveStream, type StreamWords } from '../../hub/sse.ts'
import { phoneOf } from '../store.ts'
import { asked, phoneIn, type AppApiDeps } from './context.ts'
import { noticeOf } from './notices.ts'
import { isChatShown } from './shown-chats.ts'

// The stream of the app (decision 232): Score's own event log in the app's words. The numbers are the log's, so a phone goes on where
// it stopped and misses nothing.

type Changed = z.infer<typeof AppChangedSchema>
/** What the phone should read again. An event that isn't named here is none of its business. */
export function changedBy(event: DeepReadonly<StreamEvent>): Changed | null {
  switch (event.type) {
    case 'message.created':
    case 'message.completed':
    case 'message.updated':
    case 'message.deleted':
      return { what: 'chat', id: event.data.roomId }
    case 'room.upserted':
      return { what: 'chats', id: event.data.id }
    case 'job.upserted':
      return { what: 'chats', id: event.data.roomId }
    case 'job.deleted':
    case 'room.deleted':
      return { what: 'chats', id: null }
    case 'approval.requested':
    case 'approval.updated':
    case 'question.requested':
    case 'question.updated':
      return { what: 'waiting', id: event.data.id }
    case 'exchange.upserted':
    case 'orchestration.upserted':
    case 'code.ask.updated':
      return { what: 'waiting', id: null }
    case 'task.upserted':
      return { what: 'task', id: event.data.id }
    case 'agent.updated':
      return { what: 'agent', id: event.data.id }
    case 'home.changed':
      return { what: 'home', id: null }
    default:
      return null
  }
}

/**
 * All of one event in one piece. Only its last frame carries the number: a phone that got half of it before its connection broke
 * asks for that event again. Null: nothing for this phone.
 */
export function framesOf(
  event: DeepReadonly<StreamEvent>,
  notice: AppNotice | null,
  noticesOnly: boolean,
): string | null {
  const frames: [string, unknown][] = []
  if (!noticesOnly) {
    if (event.type === 'message.delta') {
      const { roomId, messageId, append } = event.data
      frames.push(['text', { chatId: roomId, messageId, append }])
    }
    const changed = changedBy(event)
    if (changed) frames.push(['changed', changed])
  }
  if (notice) frames.push(['notice', notice])
  if (frames.length === 0) return null
  return frames
    .map(([name, data], at) => {
      const id = at === frames.length - 1 ? `id: ${event.seq}\n` : ''
      return `${id}event: ${name}\ndata: ${JSON.stringify(data)}\n\n`
    })
    .join('')
}
/** The chat that an event is in or about. */
function chatOf(event: DeepReadonly<StreamEvent>): string | null {
  if (event.type === 'room.upserted') return event.data.id
  if (event.type === 'room.deleted') return null
  return 'roomId' in event.data && typeof event.data.roomId === 'string' ? event.data.roomId : null
}
/** Of a chat that this phone doesn't see nothing is told: not what is written in it, and not that it is there. */
const isTold = (sqlite: DatabaseSync, event: DeepReadonly<StreamEvent>): boolean => {
  if (!/^(?:message|room|job)\./.test(event.type)) return true
  const chatId = chatOf(event)
  return chatId === null || isChatShown(sqlite, chatId)
}
const HEARTBEAT_MS = 25_000

export function streamRoute(app: FastifyInstance, deps: AppApiDeps): void {
  const { db, clock, getEpoch, onError } = deps
  const fanout = createFanout(deps.ingest)
  app.addHook('preClose', async () => fanout.close())

  app.get('/stream', async (request, reply) => {
    const { since, epoch, notices } = asked(AppStreamQuerySchema, request.query)
    const { id } = phoneIn(request)
    const words: StreamWords = {
      hello: (at) => `event: hello\ndata: ${JSON.stringify({ epoch: at.epoch, seq: at.head })}\n\n`,
      event: (event) =>
        db.read((sqlite) => {
          if (!isTold(sqlite, event)) return null
          // Its settings as they are now: they count from the next notice on.
          const settings = () => phoneOf(sqlite, id)?.settings
          const notice = noticeOf(sqlite, event, settings, clock())
          return framesOf(event, notice, notices !== undefined)
        }),
      reset: (_reason, seq) => `id: ${seq}\nevent: reset\ndata: ${JSON.stringify({ seq })}\n\n`,
      // Without `data` it is no event, only the number: what this phone never hears of isn't gone through again.
      heartbeat: (seq) => (seq > 0 ? `id: ${seq}\n\n` : ': \n\n'),
    }
    reply.hijack()
    reply.raw.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-store',
    })
    if (reply.raw.destroyed) return
    await serveStream(
      reply.raw,
      { ...(since === undefined ? {} : { cursor: since }), ...(epoch ? { epoch } : {}) },
      { db, fanout, getEpoch, words, heartbeatMs: HEARTBEAT_MS, logError: onError },
    )
  })
}
