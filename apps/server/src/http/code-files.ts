import {
  CodeFileNamesSchema,
  CodeFolderListSchema,
  CodeSearchQuerySchema,
  CodeSearchSchema,
  FolderRefSchema,
} from '@score/contract'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'
import type { CodeChanged } from '../code/changed.ts'
import { isClosed, type CodeFolders } from '../code/folders.ts'
import type { ScoreDb } from '../db/index.ts'
import { HttpError } from '../errors.ts'
import type { Workspace } from '../workspace/workspace.ts'
import { codeRoutes } from './code-guard.ts'
import { answering, assertRoot, registerFolderFiles } from './folder-files.ts'
import { requestIdempotency } from './idempotency.ts'

const RefParams = z.object({ ref: FolderRefSchema })

/** Ends when the page doesn't wait any more: the person typed on, or left. */
function whileWaited(reply: FastifyReply): AbortSignal {
  const left = new AbortController()
  reply.raw.once('close', () => left.abort())
  return left.signal
}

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
  codeRoutes(app, (scope) => {
    scope.get('/api/code/folders', async () => {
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

    scope.get(
      '/api/code/folders/:ref/files',
      answering(async (request, reply) => {
        const gone = whileWaited(reply)
        const { search } = await open(request)
        return CodeFileNamesSchema.parse(await search.names(gone))
      }),
    )
    scope.get(
      '/api/code/folders/:ref/search',
      answering(async (request, reply) => {
        const asked = CodeSearchQuerySchema.parse(request.query)
        const gone = whileWaited(reply)
        const { search } = await open(request)
        const wanted = {
          ...{ text: asked.text, matchCase: asked.case === '1', wholeWord: asked.word === '1' },
        }
        return CodeSearchSchema.parse(await search.search(wanted, gone))
      }),
    )
  })
}
