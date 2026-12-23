import {
  CodeAskAnswerSchema,
  CodeAskListSchema,
  CodeAskSchema,
  CodeCommandListSchema,
  CodeCommandRequestSchema,
  FolderRefSchema,
} from '@score/contract'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { humanGuard, requirePaired } from '../auth/human.ts'
import type { CodeAsks } from '../code/asks.ts'
import type { CodeCommands } from '../code/command.ts'
import type { ScoreDb } from '../db/index.ts'
import { requestIdempotency } from './idempotency.ts'

const RefParams = z.object({ ref: FolderRefSchema })
const IdParams = z.object({ id: z.string().min(1).max(100) })
const CommandParams = RefParams.extend(IdParams.shape)
const RestQuery = z.object({ after: z.coerce.number().int().nonnegative().default(0) })
/** A line of 8 KB with every character written out, and the reasons; or a push of 1,000 commits. */
export const ASK_MAX_BYTES = 512 * 1024

/** The terminal of Code and what it asks (contract §30). Reading needs a paired browser too: the output is behind no other door. */
export function registerCodeCommandRoutes(
  app: FastifyInstance,
  deps: { db: ScoreDb; commands: CodeCommands; asks: CodeAsks; clock?: () => number },
): void {
  const { db, commands, asks, clock } = deps
  void app.register(async (scope) => {
    // onRequest: before a body is read.
    scope.addHook('onRequest', async (request, reply) => {
      requirePaired(app.pairing, request.headers.cookie)
      void reply.header('Cache-Control', 'no-store')
    })
    // And once the body is there: a browser that was removed meanwhile could have held it back.
    scope.addHook('preHandler', humanGuard(app.pairing))
    const once = requestIdempotency(db, clock, ASK_MAX_BYTES)

    const base = '/api/code/folders/:ref/commands'
    scope.post(base, once, async (request, reply) => {
      const { ref } = RefParams.parse(request.params)
      const { line } = CodeCommandRequestSchema.parse(request.body)
      return reply.code(201).send(await commands.runLine(ref, line))
    })
    scope.get(base, async (request) => {
      const { ref } = RefParams.parse(request.params)
      return CodeCommandListSchema.parse({ commands: await commands.list(ref) })
    })
    scope.get(`${base}/:id`, async (request) => {
      const { ref, id } = CommandParams.parse(request.params)
      return commands.rest(ref, id, RestQuery.parse(request.query).after)
    })
    // Without a receipt: a second Stop does nothing by itself, and the answer holds the output, which is stored once only.
    scope.post(`${base}/:id/stop`, async (request) => {
      const { ref, id } = CommandParams.parse(request.params)
      z.strictObject({}).parse(request.body ?? {})
      return commands.stop(ref, id)
    })

    scope.get('/api/code/asks', async () => CodeAskListSchema.parse({ asks: asks.list() }))
    scope.post('/api/code/asks/:id/answer', once, async (request) => {
      const { id } = IdParams.parse(request.params)
      const { choice, digest } = CodeAskAnswerSchema.parse(request.body)
      return CodeAskSchema.parse(await asks.answer(id, choice, digest))
    })
  })
}
