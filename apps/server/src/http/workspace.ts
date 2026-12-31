import { rootPolicyFor, type RootPolicyConfig } from '../workspace/root-policy.ts'
import {
  WorkspaceGitSchema,
  WorkspaceInfoSchema,
  WorkspaceNamesRequestSchema,
  WorkspaceNamesSchema,
  WorkspaceRootRequestSchema,
  WorkFolderSchema,
  folderOfMessage,
} from '@score/contract'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { isAbsolute } from 'node:path'
import { HttpError } from '../errors.ts'
import type { EnginePort } from '../engines/registry.ts'
import { checkRoot, type RootPolicy } from '../workspace/policy.ts'
import {
  createAgentWorkspaces,
  folderKey,
  type AgentWorkspaces,
} from '../workspace/agent-workspace.ts'
import { ownPath } from '../domain/exchanges/chat-files.ts'
import { answering, assertRoot, PathQuery, registerFolderFiles } from './folder-files.ts'
import { registerReplyPicture } from './reply-picture.ts'
import { gitStatus } from '../workspace/git.ts'
import { MAX_TEXT_BYTES, MAX_UPLOAD_BYTES, type Workspace } from '../workspace/workspace.ts'

const AgentParams = z.object({ agentId: z.string().min(1).max(256) })
const FolderQuery = z.object({ folder: WorkFolderSchema.optional() })
const WHOSE = 'This agent’s workspace'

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
  const all = workspaces ?? createAgentWorkspaces(port, config, policy)
  const { info, open: openWorkspace, openNamed, alias } = all

  const open = async (request: FastifyRequest, agentId: string): Promise<Workspace> => {
    const { folder } = FolderQuery.parse(request.query ?? {})
    if (folder !== undefined) {
      // Where a turn worked is shown here and changed in Code, which has its own rules for a project.
      if (request.method !== 'GET' && request.method !== 'HEAD')
        throw new HttpError(409, 'conflict', 'Files of this folder are changed in Code.')
      return openNamed(agentId, folder)
    }
    return openWorkspace(
      agentId,
      (event) =>
        // Path, size and operation only; never content.
        request.log.info({ agentId, workspace: event }, 'workspace write'),
      (root) => assertRoot(request, root, WHOSE),
    )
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
      answering(async (request) => {
        const { agentId } = AgentParams.parse(request.params)
        const { root, available, reason } = await info(agentId)
        return WorkspaceInfoSchema.parse({ root, available, reason })
      }),
    )

    scope.put(
      `${base}/root`,
      answering(async (request) => {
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
      answering(async (request, reply) => {
        const { agentId } = AgentParams.parse(request.params)
        const { root, available } = await info(agentId)
        if (available && root !== null) assertRoot(request, root, WHOSE)
        void reply.header('Cache-Control', 'no-store')
        const status = available && root !== null ? await gitStatus(root) : null
        if (status === null) return reply.type('application/json; charset=utf-8').send('null')
        return WorkspaceGitSchema.parse(status)
      }),
    )

    // Which names in an agent's text are files of its folder. POST only because of the length of the question.
    scope.post(
      `${base}/names`,
      { bodyLimit: MAX_TEXT_BYTES },
      answering(async (request) => {
        const { agentId } = AgentParams.parse(request.params)
        const { names } = WorkspaceNamesRequestSchema.parse(request.body)
        const { root, cwd, available } = await info(agentId)
        const own =
          !available || root === null
            ? null
            : {
                workspace: await open(request, agentId),
                folders: [root, cwd, alias(agentId)].filter((folder) => folder !== null),
              }
        const files: z.infer<typeof WorkspaceNamesSchema>['files'] = []
        const add = async (at: typeof own, name: string, where: object) => {
          const found = at && ownPath(name, at.folders)
          if (!at || typeof found !== 'object' || found === null) return false
          if (await at.workspace.has(found.path)) files.push({ name, path: found.path, ...where })
          return true
        }
        // Where the turn worked that wrote the message (NEW RF-5): one folder is opened once.
        const opened = new Map<string, Promise<typeof own>>()
        const placeOf = (messageId: string, full?: string) => {
          const key = `${messageId}\n${full ?? ''}`
          const one =
            opened.get(key) ??
            openNamed(agentId, folderOfMessage(messageId), full).then(
              (workspace) =>
                workspace.root === root ? own : { workspace, folders: [workspace.root] },
              () => null,
            )
          opened.set(key, one)
          return one
        }
        for (const asked of names) {
          if (typeof asked === 'string') {
            await add(own, asked, {})
            continue
          }
          const { name, messageId } = asked
          // Of an old message only a full path can tell.
          const at =
            (await placeOf(messageId)) ?? (isAbsolute(name) ? await placeOf(messageId, name) : null)
          if (at === own) await add(own, name, { messageId })
          else if (
            !(await add(at, name, { messageId, folder: folderKey(at?.workspace.root ?? '') }))
          )
            if (isAbsolute(name)) await add(own, name, { messageId })
        }
        return WorkspaceNamesSchema.parse({ files })
      }),
    )

    registerReplyPicture(scope, base, all)
    registerFolderFiles(scope, base, (request) =>
      open(request, AgentParams.parse(request.params).agentId),
    )
    scope.post(
      `${base}/upload`,
      { bodyLimit: MAX_UPLOAD_BYTES },
      answering(async (request, reply) => {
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
