import { CodeFolderListSchema, FolderRefSchema } from '@score/contract'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { requirePaired } from '../auth/human.ts'
import type { CodeChanged } from '../code/changed.ts'
import { isClosed, type CodeFolders } from '../code/folders.ts'
import type { ScoreDb } from '../db/index.ts'
import { HttpError } from '../errors.ts'
import type { Workspace } from '../workspace/workspace.ts'
import { assertRoot, registerFolderFiles } from './folder-files.ts'
import { requestIdempotency } from './idempotency.ts'

const RefParams = z.object({ ref: FolderRefSchema })

/** Code's folders and their files (contract §30). The files themselves are the routes of an agent's Workspace page. */
export function registerCodeFileRoutes(
  app: FastifyInstance,
  deps: {
    db: ScoreDb
    folders: CodeFolders
    changed: Pick<CodeChanged, 'tell'>
    clock?: () => number
  },
): void {
  const { db, folders, changed, clock } = deps
  void app.register(async (scope) => {
    // onRequest: before a body is read.
    scope.addHook('onRequest', async (request) =>
      requirePaired(app.pairing, request.headers.cookie),
    )

    scope.get('/api/code/folders', async (_, reply) => {
      void reply.header('Cache-Control', 'no-store')
      return CodeFolderListSchema.parse({ folders: await folders.list() })
    })

    const open = async (request: FastifyRequest): Promise<Workspace> => {
      const { ref } = RefParams.parse(request.params)
      const folder = await folders.openFiles(ref, (event, key) => {
        // Path, size and operation only; never content.
        request.log.info({ folder: ref, workspace: event }, 'workspace write')
        changed.tell(key)
      })
      if (isClosed(folder)) throw new HttpError(folder.status, folder.code, folder.reason)
      assertRoot(request, folder.root, 'This folder')
      return folder.workspace
    }
    registerFolderFiles(scope, '/api/code/folders/:ref', open, requestIdempotency(db, clock))
  })
}
