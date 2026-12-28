import {
  AppStreamQuerySchema,
  type AppChangedSchema,
  type AppNotice,
  type AppStanding,
  type StreamEvent,
} from '@score/contract'
import type { FastifyInstance } from 'fastify'
import type { DatabaseSync } from 'node:sqlite'
import type { z } from 'zod'
import { plainPiece } from '../../domain/exchanges/plain-reply.ts'
import { messageFromRow } from '../../domain/rooms.ts'
import { createFanout } from '../../hub/fanout.ts'
import type { DeepReadonly } from '../../hub/ingest.ts'
import { serveStream, type StreamWords } from '../../hub/sse.ts'
import { phoneOf } from '../store.ts'
import { asked, phoneIn, type AppApiDeps } from './context.ts'
import { noticeOf } from './notices.ts'
import { worksOnScreen } from './screens-view.ts'
import { isChatShown } from './shown-chats.ts'
import { mayWaitElsewhere, otherNotices, standingOf } from './standing.ts'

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
    case 'workflow.run.upserted':
    case 'code.ask.updated':
    case 'connector.updated':
    case 'orchestration.fence.updated':
      return { what: 'waiting', id: null }
    case 'task.upserted':
      return { what: 'task', id: event.data.id }
    case 'agent.updated':
      return { what: 'agent', id: event.data.id }
    case 'knowledge.changed':
      return { what: 'note', id: event.data.path }
    case 'home.changed':
      return { what: 'home', id: null }
    default:
      return null
  }
}

/** The words of an event that the phone adds to what it has, without what is only for Score; null: it reads the chat again. */
function pieceOf(sqlite: DatabaseSync, event: DeepReadonly<StreamEvent>): string | null {
  if (event.type !== 'message.delta') return ''
  const { messageId, append } = event.data
  const row = sqlite.prepare('SELECT * FROM messages WHERE id = ?').get(messageId)
  const last = row && messageFromRow(row).parts.findLast((part) => part.kind === 'text')
  return last?.kind === 'text' ? plainPiece(last.text, append) : append
}

/**
 * All of one event in one piece. Only its last frame carries the number: a phone that got half of it before its connection broke
 * asks for that event again. Null: nothing for this phone.
 */
export function framesOf(
  event: DeepReadonly<StreamEvent>,
  notices: readonly AppNotice[],
  noticesOnly: boolean,
  standing: AppStanding | null,
  /** The agent that began to work on its screen, or isn't any more. */
  screenOf: string | null = null,
  /** Of a piece of a text: see `pieceOf`. */
  piece: string | null = event.type === 'message.delta' ? event.data.append : '',
): string | null {
  const frames: [string, unknown][] = []
  if (!noticesOnly) {
    if (event.type === 'message.delta') {
      const { roomId, messageId } = event.data
      if (piece === null) frames.push(['changed', { what: 'chat', id: roomId }])
      else if (piece !== '') frames.push(['text', { chatId: roomId, messageId, append: piece }])
    }
    const changed = changedBy(event)
    if (changed) frames.push(['changed', changed])
    if (event.type === 'knowledge.changed' && event.data.to !== null)
      frames.push(['changed', { what: 'note', id: event.data.to }])
    if (screenOf !== null) frames.push(['changed', { what: 'screen', id: screenOf }])
    // The work of a trigger, which is of a chat and may ask to send its result back.
    if (changed?.what === 'chats' && mayWaitElsewhere(event)) frames.push(['changed', { what: 'waiting', id: null }]) // prettier-ignore
  }
  for (const notice of notices) frames.push(['notice', notice])
  if (standing) frames.push(['standing', standing])
  if (frames.length === 0) return null
  return frames
    .map(([name, data], at) => {
      const id = at === frames.length - 1 ? `id: ${event.seq}\n` : ''
      return `${id}event: ${name}\ndata: ${JSON.stringify(data)}\n\n`
    })
    .join('')
}
/** Whose work on a screen may have begun or ended with this event. */
function mayBeOnScreen(event: DeepReadonly<StreamEvent>): string | null {
  if (event.type === 'run.updated') return event.data.agentId
  if (event.type === 'agent.updated') return event.data.id
  return event.type === 'watch.frame' && event.data.surface === 'browser' ? event.data.agentId : null // prettier-ignore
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
    const { since, epoch, notices, beat } = asked(AppStreamQuerySchema, request.query)
    const { id } = phoneIn(request)
    /** What still waits, when it is another list than the phone has. Only after it has caught up: before that, it is given one. */
    let told: string | null = null
    const standingNow = (sqlite: DatabaseSync): AppStanding | null => {
      const phone = beat === undefined ? undefined : phoneOf(sqlite, id)
      const now = phone && standingOf(sqlite, deps, phone)
      if (!now || JSON.stringify(now.items) === told) return null
      told = JSON.stringify(now.items)
      return now
    }
    /** What was told of each screen. Only a change of it is, so an agent at work makes no noise with each of its steps. */
    const screens = new Map<string, boolean>()
    const screenNow = (sqlite: DatabaseSync, event: DeepReadonly<StreamEvent>): string | null => {
      const agentId = notices === undefined ? mayBeOnScreen(event) : null
      if (agentId === null || !deps.screens.has(sqlite, agentId)) return null
      const now = worksOnScreen(sqlite, agentId)
      // Nothing told yet, and this work only begins: the phone knows nothing else.
      const begins = event.type === 'run.updated' && event.data.endedAt === null
      const before = screens.get(agentId) ?? (begins ? false : undefined)
      screens.set(agentId, now)
      return before === now ? null : agentId
    }
    const standingFrame = (seq: number) => {
      const now = db.read(standingNow)
      return now && `id: ${seq}\nevent: standing\ndata: ${JSON.stringify(now)}\n\n`
    }
    const words: StreamWords = {
      hello: (at) => `event: hello\ndata: ${JSON.stringify({ epoch: at.epoch, seq: at.head })}\n\n`,
      event: (event) =>
        db.read((sqlite) => {
          if (!isTold(sqlite, event)) return null
          // Its settings as they are now: they count from the next notice on.
          const settings = () => phoneOf(sqlite, id)?.settings
          const notice = noticeOf(sqlite, event, settings, clock())
          const all = [...(notice ? [notice] : []), ...otherNotices(sqlite, deps, event, settings, clock())] // prettier-ignore
          const what = told === null ? undefined : changedBy(event)?.what
          const mayDiffer = what === 'waiting' || what === 'task' || (told !== null && mayWaitElsewhere(event)) // prettier-ignore
          const standing = mayDiffer ? standingNow(sqlite) : null
          const isShown = notices === undefined
          const piece = isShown ? pieceOf(sqlite, event) : ''
          return framesOf(event, all, !isShown, standing, screenNow(sqlite, event), piece)
        }),
      reset: (_reason, seq) => `id: ${seq}\nevent: reset\ndata: ${JSON.stringify({ seq })}\n\n`,
      // Without `data` it is no event, only the number: what this phone never hears of isn't gone through again.
      // Some things end by the clock alone, without an event.
      heartbeat: (seq) =>
        (told !== null && standingFrame(seq)) || (seq > 0 ? `id: ${seq}\n\n` : ': \n\n'),
      ...(beat === undefined ? {} : { caughtUp: (seq) => standingFrame(seq) ?? '' }),
    }
    // Twice the time between two signs of life, in place of the two minutes of the door.
    if (beat !== undefined) request.raw.socket.setTimeout(2 * beat * 1000)
    reply.hijack()
    reply.raw.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-store',
    })
    if (reply.raw.destroyed) return
    await serveStream(
      reply.raw,
      { ...(since === undefined ? {} : { cursor: since }), ...(epoch ? { epoch } : {}) },
      {
        db,
        fanout,
        getEpoch,
        words,
        heartbeatMs: beat === undefined ? HEARTBEAT_MS : beat * 1000,
        logError: onError,
      },
    )
  })
}
