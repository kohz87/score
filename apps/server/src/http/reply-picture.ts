import { WorkFolderSchema } from '@score/contract'
import type { FastifyInstance } from 'fastify'
import { isAbsolute } from 'node:path'
import { z } from 'zod'
import { ownPath } from '../domain/exchanges/chat-files.ts'
import { HttpError } from '../errors.ts'
import { foldersOf, type AgentWorkspaces } from '../workspace/agent-workspace.ts'
import { WorkspaceError } from '../workspace/policy.ts'
import type { Workspace } from '../workspace/workspace.ts'

// A picture that an agent named in its reply (decision 273). The page asks with the name as it was written and draws what comes; what
// may be shown is decided here alone, and each refusal is a sentence for the person.

const Params = z.object({ agentId: z.string().min(1).max(256) })
const Query = z.object({
  path: z.string().min(1).max(4096),
  folder: WorkFolderSchema.optional(),
})

const NOT_THERE = 'This picture isn’t there.'
const OUTSIDE = 'This picture isn’t in the folder that the agent worked in.'
const PROTECTED = 'This picture is in a hidden or protected place.'
const NO_PICTURE = 'Score shows only PNG, JPEG, WebP and GIF pictures here.'
const SAID: Readonly<Record<string, string>> = {
  ...{ not_found: NOT_THERE, outside_workspace: OUTSIDE, blocked: PROTECTED },
  ...{ not_a_picture: NO_PICTURE, not_a_file: NO_PICTURE },
}

/** The folder where the turn worked, and what its agent calls it. */
async function placeOf(
  workspaces: AgentWorkspaces,
  agentId: string,
  folder: string | undefined,
  name: string,
): Promise<{ workspace: Workspace; folders: string[] }> {
  const own = async () => ({
    workspace: await workspaces.open(agentId),
    folders: await foldersOf(workspaces, agentId),
  })
  if (folder === undefined) return own()
  try {
    const workspace = await workspaces.openNamed(agentId, folder, name)
    const folders = await foldersOf(workspaces, agentId)
    return {
      workspace,
      folders: folders.includes(workspace.root) ? folders : [workspace.root],
    }
  } catch (error) {
    // Nobody knows the folder of an old message; a full path says itself that it is in the agent's own.
    if (!isAbsolute(name)) throw error
    const at = await own().catch(() => null)
    if (at === null || typeof ownPath(name, at.folders) !== 'object') throw error
    return at
  }
}

export function registerReplyPicture(
  scope: FastifyInstance,
  base: string,
  workspaces: AgentWorkspaces,
): void {
  scope.get(`${base}/picture`, async (request, reply) => {
    const { agentId } = Params.parse(request.params)
    const { path: name, folder } = Query.parse(request.query)
    try {
      const { workspace, folders } = await placeOf(workspaces, agentId, folder, name)
      const found = ownPath(name, folders)
      if (found === 'outside') throw new HttpError(403, 'outside_workspace', OUTSIDE)
      if (found === 'secret') throw new HttpError(403, 'blocked', PROTECTED)
      const read = await workspace.read(found.path, { picture: true })
      if (read.kind === 'binary' && read.reason === 'too_large')
        throw new HttpError(413, 'payload_too_large', 'This picture is too large to show here.')
      // Its name says picture and its bytes don't.
      if (read.kind !== 'raw') throw new HttpError(415, 'not_a_picture', NO_PICTURE)
      return await reply
        .header('X-Content-Type-Options', 'nosniff')
        .header('Content-Security-Policy', "default-src 'none'; sandbox")
        .header('Cache-Control', 'no-store')
        .header('Content-Type', read.contentType)
        .header('Content-Disposition', 'inline')
        .send(read.bytes)
    } catch (error) {
      if (!(error instanceof WorkspaceError)) throw error
      throw new HttpError(error.status, error.code, SAID[error.code] ?? error.message)
    }
  })
}
