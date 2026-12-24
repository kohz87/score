import {
  WorkspaceBinarySchema,
  WorkspaceCreateRequestSchema,
  WorkspaceMoveRequestSchema,
  WorkspaceTreeSchema,
  WorkspaceWriteRequestSchema,
} from '@score/contract'
import type { FastifyInstance, FastifyReply, FastifyRequest, RouteShorthandOptions } from 'fastify'
import { z } from 'zod'
import { HttpError } from '../errors.ts'
import { WorkspaceError } from '../workspace/policy.ts'
import { MAX_TEXT_BYTES, type Workspace } from '../workspace/workspace.ts'
import { runsScripts, sendPage } from './page-view.ts'

// The file routes of a folder, whoever's it is: an agent's Workspace page (contract §8) and Code (§30) both call this, so
// limits, secret names, etags and 412 can't differ between them.

// The root the browser is showing (WorkspaceInfo.root). Optional so older callers keep working; when present and not
// the agent's current root the request is refused instead of landing in another workspace.
const RootQuery = z.object({ root: z.string().max(4096).optional() })
export const PathQuery = RootQuery.extend({ path: z.string().max(4096).default('') })
const FileQuery = PathQuery.extend({
  download: z.enum(['1']).optional(),
  view: z.enum(['page']).optional(),
  scripts: z.enum(['1']).optional(),
})
const DeleteQuery = PathQuery.extend({ recursive: z.enum(['1']).optional() })

/** Refuses a request made for another folder than the one that is open. `whose`: "This agent’s workspace". */
export function assertRoot(request: FastifyRequest, current: string, whose: string): void {
  const { root } = RootQuery.parse(request.query ?? {})
  if (root !== undefined && root !== current)
    throw new HttpError(
      409,
      'workspace_changed',
      `${whose} changed after it was shown. Reload it.`,
      { root: current },
    )
}

// Domain errors keep their status and code; anything else is the usual 500.
export function answering(
  work: (request: FastifyRequest, reply: FastifyReply) => Promise<unknown>,
) {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    try {
      return await work(request, reply)
    } catch (error) {
      if (error instanceof WorkspaceError)
        throw new HttpError(error.status, error.code, error.message, error.details)
      throw error
    }
  }
}

/** `posts`: what the routes that make or move something get besides, such as `Idempotency-Key`. */
export function registerFolderFiles(
  scope: FastifyInstance,
  base: string,
  open: (request: FastifyRequest) => Promise<Workspace>,
  posts: RouteShorthandOptions = {},
): void {
  scope.get(
    `${base}/tree`,
    answering(async (request) => {
      const { path } = PathQuery.parse(request.query)
      const workspace = await open(request)
      return WorkspaceTreeSchema.parse({ entries: await workspace.list(path) })
    }),
  )

  scope.get(
    `${base}/file`,
    answering(async (request, reply) => {
      const { path, download, view, scripts } = FileQuery.parse(request.query)
      const workspace = await open(request)
      const result = await workspace.read(path, download ? { download: true } : {})
      void reply
        .header('X-Content-Type-Options', 'nosniff')
        .header('Content-Security-Policy', "default-src 'none'; sandbox")
        .header('Cache-Control', 'no-store')
      switch (result.kind) {
        case 'text':
          if (view === 'page' && /\.html?$/i.test(path))
            return sendPage(reply, result.content, runsScripts(request, scripts))
          // Said before somebody types in it, not when they save.
          if (result.fixed) void reply.header('X-Score-Read-Only', result.fixed)
          return reply
            .header('Content-Type', 'text/plain; charset=utf-8')
            .header('ETag', `"${result.etag}"`)
            .send(result.content)
        case 'raw':
          if (result.contentType === 'application/pdf')
            return reply
              .header('Content-Type', 'application/octet-stream')
              .header(
                'Content-Disposition',
                `attachment; filename*=UTF-8''${encodeURIComponent(path.split('/').pop() ?? 'file.pdf')}`,
              )
              .header('ETag', `"${result.etag}"`)
              .send(result.bytes)
          return reply
            .header('Content-Type', result.contentType)
            .header('Content-Disposition', 'inline')
            .header('ETag', `"${result.etag}"`)
            .send(result.bytes)
        case 'download':
          return reply
            .header('Content-Type', 'application/octet-stream')
            .header(
              'Content-Disposition',
              `attachment; filename*=UTF-8''${encodeURIComponent(result.name)}`,
            )
            .send(result.bytes)
        case 'binary':
          return reply.send(
            WorkspaceBinarySchema.parse({
              binary: true,
              size: result.size,
              reason: result.reason,
            }),
          )
      }
    }),
  )

  scope.put(
    `${base}/file`,
    // The JSON-escaped form of 1 MiB of text can be several times larger than the text.
    { bodyLimit: 6 * MAX_TEXT_BYTES },
    answering(async (request) => {
      const { path } = PathQuery.parse(request.query)
      const body = WorkspaceWriteRequestSchema.parse(request.body)
      const workspace = await open(request)
      const { etag } = await workspace.write(path, body.content, body.etag, {
        folders: true,
      })
      return { etag }
    }),
  )

  scope.post(
    `${base}/entries`,
    posts,
    answering(async (request, reply) => {
      const body = WorkspaceCreateRequestSchema.parse(request.body)
      const workspace = await open(request)
      await workspace.create(body.path, body.kind)
      return reply.code(201).send({})
    }),
  )
  scope.post(
    `${base}/move`,
    posts,
    answering(async (request) => {
      const body = WorkspaceMoveRequestSchema.parse(request.body)
      const workspace = await open(request)
      await workspace.move(body.from, body.to)
      return {}
    }),
  )
  scope.delete(
    `${base}/entries`,
    answering(async (request) => {
      const { path, recursive } = DeleteQuery.parse(request.query)
      const workspace = await open(request)
      await workspace.remove(path, recursive === '1')
      return {}
    }),
  )
}
