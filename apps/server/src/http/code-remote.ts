import { CodeAskSchema, GitRemoteRequestSchema } from '@score/contract'
import type { FastifyInstance } from 'fastify'
import { humanGuard, requirePaired } from '../auth/human.ts'
import type { CodeRemote } from '../code/remote/push-pull.ts'
import type { CodeFolders } from '../code/folders.ts'
import type { ScoreDb } from '../db/index.ts'
import { ASK_MAX_BYTES } from './code-commands.ts'
import { openForGit } from './code-git.ts'
import { requestIdempotency } from './idempotency.ts'

/** Push and pull in Code (contract §30): each only makes the question, which `code-commands.ts` takes the answer to. */
export function registerCodeRemoteRoutes(
  app: FastifyInstance,
  deps: { db: ScoreDb; folders: CodeFolders; remote: CodeRemote; clock?: () => number },
): void {
  const { db, folders, remote, clock } = deps
  void app.register(async (scope) => {
    // onRequest: before a body is read.
    scope.addHook('onRequest', async (request, reply) => {
      requirePaired(app.pairing, request.headers.cookie)
      void reply.header('Cache-Control', 'no-store')
    })
    // And once the body is there: a browser that was removed meanwhile could have held it back.
    scope.addHook('preHandler', humanGuard(app.pairing))
    const once = requestIdempotency(db, clock, ASK_MAX_BYTES)
    for (const way of ['push', 'pull'] as const)
      scope.post(`/api/code/folders/:ref/git/${way}`, once, async (request, reply) => {
        const wanted = GitRemoteRequestSchema.parse(request.body)
        const ask = await remote[way](await openForGit(folders, request), wanted)
        return reply.code(201).send(CodeAskSchema.parse(ask))
      })
  })
}
