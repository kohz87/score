import {
  BoardChangesRequestSchema,
  BoardChatRequestSchema,
  BoardIdSchema,
  BoardNameRequestSchema,
  BoardUndoRequestSchema,
} from '@score/contract'
import type { AgentSummary } from '@score/contract'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { humanGuard } from '../auth/human.ts'
import type { ScoreDb } from '../db/index.ts'
import { PERSON } from '../domain/boards/apply.ts'
import type { Boards } from '../domain/boards/boards.ts'
import { HttpError } from '../errors.ts'
import { requestIdempotency } from './idempotency.ts'

const Params = z.object({ id: BoardIdSchema })
const Query = z.object({
  // `Number('')` is 0, which would ask for everything.
  since: z
    .string()
    .regex(/^\d{1,15}$/)
    .transform(Number),
})
const boardId = (request: FastifyRequest) => Params.parse(request.params).id

/** Boards (contract section 28). Only a paired browser gets here, and it is always the person who asks. */
export function registerBoardRoutes(
  app: FastifyInstance,
  {
    db,
    boards,
    agents,
    clock,
  }: {
    db: ScoreDb
    boards: Boards
    agents: () => Promise<Pick<AgentSummary, 'id' | 'name'>[]>
    clock?: () => number
  },
): void {
  const guard = { preHandler: humanGuard(app.pairing) }
  const receipts = requestIdempotency(db, clock)
  // Changes and undos know what was sent twice by their `changeId`.
  const once = { preHandler: [guard.preHandler, receipts.preHandler], onSend: receipts.onSend }

  app.get('/api/boards', guard, async () => ({ boards: boards.list() }))
  app.post('/api/boards', once, async (request, reply) => {
    const { name } = BoardNameRequestSchema.parse(request.body)
    return reply.code(201).send(await boards.make(name))
  })
  app.get('/api/boards/:id', guard, async (request) => boards.read(boardId(request)))
  app.patch('/api/boards/:id', once, async (request) => {
    const { name } = BoardNameRequestSchema.parse(request.body)
    return boards.rename(boardId(request), name)
  })
  app.delete('/api/boards/:id', once, async (request, reply) => {
    await boards.remove(boardId(request))
    return reply.code(204).send()
  })
  app.post('/api/boards/:id/chats', once, async (request, reply) => {
    const { agentId } = BoardChatRequestSchema.parse(request.body)
    const agent = (await agents()).find(({ id }) => id === agentId)
    if (!agent) throw new HttpError(404, 'not_found', 'Couldn’t find that agent.')
    const { room, made } = await boards.chat(boardId(request), agent)
    return reply.code(made ? 201 : 200).send(room)
  })
  app.get('/api/boards/:id/changes', guard, async (request) =>
    boards.since(boardId(request), Query.parse(request.query).since),
  )
  app.post('/api/boards/:id/changes', guard, async (request) => {
    const { changes } = BoardChangesRequestSchema.parse(request.body)
    return boards.change(boardId(request), changes, PERSON, null)
  })
  app.post('/api/boards/:id/undo', guard, async (request) => {
    const undo = BoardUndoRequestSchema.parse(request.body)
    const id = boardId(request)
    return 'runId' in undo
      ? boards.undoRun(id, undo.changeId, undo.runId)
      : boards.undo(id, undo.changeId, 'seq' in undo ? undo.seq : undo.seqs, PERSON)
  })
}
