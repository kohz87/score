import {
  drawnBlock,
  drawnTitle,
  namedKind,
  pageNeedsFiles,
  ReplyPageSchema,
  WorkFolderSchema,
  type NamedKind,
} from '@score/contract'
import type { FastifyInstance } from 'fastify'
import { isAbsolute } from 'node:path'
import { z } from 'zod'
import { ownPath } from '../domain/exchanges/chat-files.ts'
import { HttpError } from '../errors.ts'
import { foldersOf, type AgentWorkspaces } from '../workspace/agent-workspace.ts'
import { WorkspaceError } from '../workspace/policy.ts'
import { pictureSize } from '../workspace/picture-size.ts'
import type { Workspace } from '../workspace/workspace.ts'
import { runsScripts, sendPage } from './page-view.ts'

// A picture, a drawing or a page that an agent named in its reply (decisions 273, 284). The page asks with the name as it was written
// and draws what comes; what may be shown is decided here alone, for the phone's app too, and each refusal is a sentence for the person.

const Params = z.object({ agentId: z.string().min(1).max(256) })
const Query = z.object({
  path: z.string().min(1).max(4096),
  folder: WorkFolderSchema.optional(),
  /** Of a page only: as a page in its walls; left out, what it is called. */
  view: z.enum(['page']).optional(),
  scripts: z.enum(['1']).optional(),
})

const NOT_THERE = 'This picture isn’t there.'
const OUTSIDE = 'This picture isn’t in the folder that the agent worked in.'
const PROTECTED = 'This picture is in a hidden or protected place.'
const NO_PICTURE = 'Score shows only PNG, JPEG, WebP, GIF and SVG pictures and HTML pages here.'
const TOO_LARGE = 'This picture is too large to show here.'
const BROKEN = 'The file of this picture is broken.'
const UNREADABLE = 'Score can’t read this picture.'
/** A page needs four bytes for each pixel, so a small file can take all its memory. */
const MOST_PIXELS = 40_000_000
const SAID: Readonly<Record<string, string>> = {
  ...{ not_found: NOT_THERE, outside_workspace: OUTSIDE, blocked: PROTECTED },
  ...{ not_a_picture: NO_PICTURE, not_a_file: NO_PICTURE },
  workspace_unavailable: 'Score can’t open the folder that the agent worked in.',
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

export type ReadNamed = { kind: NamedKind; title: string; type: string; bytes: Buffer }

/** What the name of a reply stands for, by every rule of its folder. It throws the sentence that says why not. */
export async function readNamed(
  workspaces: AgentWorkspaces,
  { agentId, name, folder }: { agentId: string; name: string; folder?: string | undefined },
): Promise<ReadNamed> {
  try {
    const { workspace, folders } = await placeOf(workspaces, agentId, folder, name)
    const found = ownPath(name, folders)
    if (found === 'outside') throw new HttpError(403, 'outside_workspace', OUTSIDE)
    if (found === 'secret') throw new HttpError(403, 'blocked', PROTECTED)
    const read = await workspace.read(found.path, { shown: true })
    if (read.kind === 'binary' && read.reason === 'too_large')
      throw new HttpError(413, 'payload_too_large', TOO_LARGE)
    const kind = namedKind(found.path)
    if (read.kind === 'text' && kind !== 'picture') return drawnText(kind, read.content)
    // Its name says picture and its bytes don't.
    if (read.kind !== 'raw') throw new HttpError(415, 'not_a_picture', NO_PICTURE)
    const size = pictureSize(read.contentType, read.bytes)
    if (size === null) throw new HttpError(415, 'not_a_picture', BROKEN)
    if (size.width * size.height > MOST_PIXELS)
      throw new HttpError(413, 'payload_too_large', TOO_LARGE)
    return { kind: 'picture', title: '', type: read.contentType, bytes: read.bytes }
  } catch (error) {
    if (!(error instanceof WorkspaceError)) throw error
    throw new HttpError(error.status, error.code, SAID[error.code] ?? UNREADABLE)
  }
}

function drawnText(kind: 'drawing' | 'page', code: string): ReadNamed {
  const isWhole = kind === 'page' || drawnBlock({ language: 'svg', code }) === 'drawing'
  if (!isWhole) {
    // Whole, and more than a page can hold.
    if (/<\/svg\s*>$/i.test(code.trimEnd().slice(-100)))
      throw new HttpError(413, 'payload_too_large', TOO_LARGE)
    throw new HttpError(415, 'not_a_picture', BROKEN)
  }
  return {
    ...{ kind, title: drawnTitle(kind, code), bytes: Buffer.from(code) },
    type: kind === 'page' ? 'text/html; charset=utf-8' : 'image/svg+xml; charset=utf-8',
  }
}

export function registerReplyPicture(
  scope: FastifyInstance,
  base: string,
  workspaces: AgentWorkspaces,
): void {
  scope.get(`${base}/picture`, async (request, reply) => {
    const { agentId } = Params.parse(request.params)
    const { path: name, folder, view, scripts } = Query.parse(request.query)
    const { kind, title, type, bytes } = await readNamed(workspaces, { agentId, name, folder })
    if (kind === 'page' && view === 'page')
      return sendPage(reply, bytes, runsScripts(request, scripts))
    void reply.header('X-Content-Type-Options', 'nosniff').header('Cache-Control', 'no-store')
    // Never as it is: only in the walls above.
    if (kind === 'page')
      return ReplyPageSchema.parse({
        kind,
        title,
        needsFiles: pageNeedsFiles(bytes.toString('utf8')),
      })
    return reply
      .header('Content-Security-Policy', "default-src 'none'; sandbox")
      .header('Content-Type', type)
      .header('Content-Disposition', 'inline')
      .send(bytes)
  })
}
