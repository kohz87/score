import { rootPolicyFor, type RootPolicyConfig } from '../workspace/root-policy.ts'
import {
  WorkspaceBinarySchema,
  WorkspaceCreateRequestSchema,
  WorkspaceGitSchema,
  WorkspaceInfoSchema,
  WorkspaceMoveRequestSchema,
  WorkspaceNamesRequestSchema,
  WorkspaceNamesSchema,
  WorkspaceRootRequestSchema,
  WorkspaceTreeSchema,
  WorkspaceWriteRequestSchema,
} from '@score/contract'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { HttpError } from '../errors.ts'
import { runsScripts, sendPage } from './page-view.ts'
import type { EnginePort } from '../engines/registry.ts'
import { checkRoot, type RootPolicy, WorkspaceError } from '../workspace/policy.ts'
import { createAgentWorkspaces, type AgentWorkspaces } from '../workspace/agent-workspace.ts'
import { ownPath } from '../domain/exchanges/chat-files.ts'
import { gitStatus } from '../workspace/git.ts'
import { MAX_TEXT_BYTES, MAX_UPLOAD_BYTES, Workspace } from '../workspace/workspace.ts'

const AgentParams = z.object({ agentId: z.string().min(1).max(256) })
// The root the browser is showing (WorkspaceInfo.root). Optional so older callers keep working; when present and not
// the agent's current root the request is refused instead of landing in another workspace.
const RootQuery = z.object({ root: z.string().max(4096).optional() })
const PathQuery = RootQuery.extend({ path: z.string().max(4096).default('') })
const FileQuery = PathQuery.extend({
  download: z.enum(['1']).optional(),
  view: z.enum(['page']).optional(),
  scripts: z.enum(['1']).optional(),
})
const DeleteQuery = PathQuery.extend({ recursive: z.enum(['1']).optional() })

// Team › agent › Workspace (contract §8). The agent's working folder comes from the adapter; everything about
// paths and files lives in ../workspace/ and knows nothing about Hermes. Every route is human-guarded, reads
// included: a workspace can hold secrets.
export function registerWorkspaceRoutes(
  app: FastifyInstance,
  port: EnginePort,
  config: RootPolicyConfig,
  policy: RootPolicy = rootPolicyFor(config),
  workspaces?: AgentWorkspaces,
): void {
  const {
    info,
    open: openWorkspace,
    alias,
  } = workspaces ?? createAgentWorkspaces(port, config, policy)

  function assertRoot(request: FastifyRequest, current: string): void {
    const { root } = RootQuery.parse(request.query ?? {})
    if (root !== undefined && root !== current)
      throw new HttpError(
        409,
        'workspace_changed',
        'This agent’s workspace changed after it was shown. Reload it.',
        { root: current },
      )
  }

  const open = (request: FastifyRequest, agentId: string): Promise<Workspace> =>
    openWorkspace(
      agentId,
      (event) =>
        // Path, size and operation only; never content.
        request.log.info({ agentId, workspace: event }, 'workspace write'),
      (root) => assertRoot(request, root),
    )

  // Domain errors keep their status and code; anything else is the usual 500.
  function wrap(work: (request: FastifyRequest, reply: FastifyReply) => Promise<unknown>) {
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

  // The raw-body parser lives in its own scope so no other route accepts that content type.
  void app.register(async (scope) => {
    scope.addContentTypeParser(
      'application/octet-stream',
      { parseAs: 'buffer', bodyLimit: MAX_UPLOAD_BYTES },
      (_request, body, done) => done(null, body),
    )
    // onRequest: before any body is read, so an unpaired caller can't make the server buffer megabytes.
    scope.addHook('onRequest', async (request) => {
      if (!app.pairing.isPaired(request.headers.cookie))
        throw new HttpError(
          401,
          'not_paired',
          'Pair this browser first. Open the pairing link shown in the server terminal.',
        )
    })
    const base = '/api/agents/:agentId/workspace'

    scope.get(
      base,
      wrap(async (request) => {
        const { agentId } = AgentParams.parse(request.params)
        const { root, available, reason } = await info(agentId)
        return WorkspaceInfoSchema.parse({ root, available, reason })
      }),
    )

    scope.put(
      `${base}/root`,
      wrap(async (request) => {
        const { agentId } = AgentParams.parse(request.params)
        const { path } = WorkspaceRootRequestSchema.parse(request.body)
        const current = await port.engines.workspaceOf(agentId)
        if (current.backend !== null && current.backend.trim().toLowerCase() !== 'local')
          throw new HttpError(
            409,
            'workspace_unavailable',
            'This agent works on a remote terminal.',
          )
        const checked = await checkRoot(path, policy)
        if (!checked.ok) throw new HttpError(409, 'workspace_unavailable', checked.reason)
        await port.setWorkspaceCwd(agentId, checked.real)
        request.log.info(
          { agentId, workspace: { op: 'set-root', path: checked.real } },
          'workspace root',
        )
        return WorkspaceInfoSchema.parse({ root: checked.real, available: true, reason: null })
      }),
    )

    // Branch and change count for the header badge: read-only `git status`; null when no repository.
    scope.get(
      `${base}/git`,
      wrap(async (request, reply) => {
        const { agentId } = AgentParams.parse(request.params)
        const { root, available } = await info(agentId)
        if (available && root !== null) assertRoot(request, root)
        void reply.header('Cache-Control', 'no-store')
        const status = available && root !== null ? await gitStatus(root) : null
        if (status === null) return reply.type('application/json; charset=utf-8').send('null')
        return WorkspaceGitSchema.parse(status)
      }),
    )

    scope.get(
      `${base}/tree`,
      wrap(async (request) => {
        const { agentId } = AgentParams.parse(request.params)
        const { path } = PathQuery.parse(request.query)
        const workspace = await open(request, agentId)
        return WorkspaceTreeSchema.parse({ entries: await workspace.list(path) })
      }),
    )

    scope.get(
      `${base}/file`,
      wrap(async (request, reply) => {
        const { agentId } = AgentParams.parse(request.params)
        const { path, download, view, scripts } = FileQuery.parse(request.query)
        const workspace = await open(request, agentId)
        const result = await workspace.read(path, download ? { download: true } : {})
        void reply
          .header('X-Content-Type-Options', 'nosniff')
          .header('Content-Security-Policy', "default-src 'none'; sandbox")
          .header('Cache-Control', 'no-store')
        switch (result.kind) {
          case 'text':
            if (view === 'page' && /\.html?$/i.test(path))
              return sendPage(reply, result.content, runsScripts(request, scripts))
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

    // Which names in an agent's text are files of its folder. POST only because of the length of the question.
    scope.post(
      `${base}/names`,
      { bodyLimit: MAX_TEXT_BYTES },
      wrap(async (request) => {
        const { agentId } = AgentParams.parse(request.params)
        const { names } = WorkspaceNamesRequestSchema.parse(request.body)
        const { root, cwd, available } = await info(agentId)
        if (!available || root === null) return WorkspaceNamesSchema.parse({ files: [] })
        const workspace = await open(request, agentId)
        const folders = [root, cwd, alias(agentId)].filter((folder) => folder !== null)
        const files: { name: string; path: string }[] = []
        for (const name of new Set(names)) {
          const own = ownPath(name, folders)
          if (typeof own === 'object' && (await workspace.has(own.path)))
            files.push({ name, path: own.path })
        }
        return WorkspaceNamesSchema.parse({ files })
      }),
    )

    scope.put(
      `${base}/file`,
      // The JSON-escaped form of 1 MiB of text can be several times larger than the text.
      { bodyLimit: 6 * MAX_TEXT_BYTES },
      wrap(async (request) => {
        const { agentId } = AgentParams.parse(request.params)
        const { path } = PathQuery.parse(request.query)
        const body = WorkspaceWriteRequestSchema.parse(request.body)
        const workspace = await open(request, agentId)
        const { etag } = await workspace.write(path, body.content, body.etag, {
          folders: true,
        })
        return { etag }
      }),
    )

    scope.post(
      `${base}/entries`,
      wrap(async (request, reply) => {
        const { agentId } = AgentParams.parse(request.params)
        const body = WorkspaceCreateRequestSchema.parse(request.body)
        const workspace = await open(request, agentId)
        await workspace.create(body.path, body.kind)
        return reply.code(201).send({})
      }),
    )
    scope.post(
      `${base}/move`,
      wrap(async (request) => {
        const { agentId } = AgentParams.parse(request.params)
        const body = WorkspaceMoveRequestSchema.parse(request.body)
        const workspace = await open(request, agentId)
        await workspace.move(body.from, body.to)
        return {}
      }),
    )
    scope.delete(
      `${base}/entries`,
      wrap(async (request) => {
        const { agentId } = AgentParams.parse(request.params)
        const { path, recursive } = DeleteQuery.parse(request.query)
        const workspace = await open(request, agentId)
        await workspace.remove(path, recursive === '1')
        return {}
      }),
    )
    scope.post(
      `${base}/upload`,
      { bodyLimit: MAX_UPLOAD_BYTES },
      wrap(async (request, reply) => {
        const { agentId } = AgentParams.parse(request.params)
        const { path } = PathQuery.parse(request.query)
        if (!Buffer.isBuffer(request.body))
          throw new HttpError(400, 'bad_request', 'Send the file as application/octet-stream.')
        const workspace = await open(request, agentId)
        const { size } = await workspace.upload(path, request.body)
        return reply.code(201).send({ path, size })
      }),
    )
  })
}
