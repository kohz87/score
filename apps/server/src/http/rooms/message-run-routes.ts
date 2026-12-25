import { randomUUID } from 'node:crypto'
import { RetryReplyRequestSchema } from '@score/contract'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { assertRoomFree } from '../../domain/orchestration/ownership.ts'
import { lineForRetry } from '../../domain/not-in-room.ts'
import { retryReply } from '../../domain/message-runs.ts'
import { HttpError } from '../../errors.ts'
import type { RoomRouteDeps } from './context.ts'
import { ParamsSchema } from './route-schemas.ts'
import { stopMessage } from './stop-message.ts'

export function registerMessageRunRoutes(app: FastifyInstance, deps: RoomRouteDeps): void {
  const { db, ingest, mutation, routing, assertNotRewinding } = deps

  app.post('/api/rooms/:roomId/messages/:messageId/retry', mutation, async (request, reply) => {
    assertNotRewinding(ParamsSchema.parse(request.params).roomId)
    const { roomId, messageId } = z
      .object({ roomId: ParamsSchema.shape.roomId, messageId: z.string().min(1).max(200) })
      .parse(request.params)
    db.read((sqlite) => assertRoomFree(sqlite, roomId, 'message.retry'))
    // An empty body is a plain Retry; `another` asks for a different answer (2.4.0).
    const parsed = RetryReplyRequestSchema.safeParse(request.body ?? {})
    if (!parsed.success) throw new HttpError(400, 'bad_request', 'That isn’t a valid retry.')
    const body = parsed.data
    const nonce = randomUUID()
    let replyId = ''
    await ingest.submit({
      source: 'rooms',
      identity: randomUUID(),
      apply: ({ sqlite, now }) => {
        const drafts = lineForRetry(sqlite, roomId, messageId, now)
        if (drafts) return drafts
        replyId = retryReply(sqlite, roomId, messageId, nonce, now, body)
        return []
      },
    })
    if (!replyId)
      throw new HttpError(
        409,
        'not_in_room',
        'This agent isn’t in this room any more. You can add it under your message.',
      )
    routing.kick()
    return reply.code(202).send({ messageId: replyId })
  })

  // Stop (PLAN 5.25): ends the Score-started run that is writing a streaming reply. The run's cancelled status then
  // completes the reply with "This run was stopped." through the normal path.
  app.post('/api/rooms/:roomId/messages/:messageId/stop', mutation, async (request) => {
    const { roomId, messageId } = z
      .object({ roomId: ParamsSchema.shape.roomId, messageId: z.string().min(1).max(200) })
      .parse(request.params)
    await stopMessage(deps, roomId, messageId)
    return { ok: true }
  })
}
