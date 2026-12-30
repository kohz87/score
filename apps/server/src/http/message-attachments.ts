import type { MessageAttachment, MessagePart } from '@score/contract'
import {
  pictureName,
  safeFileName,
  type AttachedDocument,
  type WorkspaceReference,
} from '../domain/attachment-input.ts'
import { HttpError } from '../errors.ts'
import { isImageType } from '../media/sniff.ts'
import type { MediaStore } from '../media/store.ts'
import type { AgentWorkspaces } from '../workspace/agent-workspace.ts'
import { assertAllowedSegments, parseRelativePath, WorkspaceError } from '../workspace/policy.ts'

export interface ResolvedAttachments {
  /** Every upload the message holds (retained in the message's transaction). */
  mediaIds: string[]
  /** The message parts, in the order the person attached them. */
  parts: MessagePart[]
  /** Handed to each addressed agent as text or as a saved file; the pictures among them only to coding agents. */
  documents: AttachedDocument[]
  references: WorkspaceReference[]
}

/**
 * Checks a message's attachments before anything is stored: uploads must exist, workspace files must be real
 * files inside the named agent's workspace (same path rules as the Workspace routes, so a blocked or outside path
 * is refused here too).
 */
export async function resolveAttachments(
  attachments: readonly MessageAttachment[],
  media: MediaStore | undefined,
  workspaces: AgentWorkspaces | undefined,
  knownAgents: readonly string[],
): Promise<ResolvedAttachments> {
  const result: ResolvedAttachments = { mediaIds: [], parts: [], documents: [], references: [] }
  const seenReferences = new Set<string>()
  for (const item of attachments) {
    if ('mediaId' in item) {
      if (result.mediaIds.includes(item.mediaId)) continue
      const stored = media?.info(item.mediaId)
      if (!media || !stored)
        throw new HttpError(400, 'bad_request', 'Couldn’t find that attachment.')
      result.mediaIds.push(item.mediaId)
      if (isImageType(stored.contentType)) {
        result.parts.push({ kind: 'image', mediaId: item.mediaId })
        const n = result.parts.filter((part) => part.kind === 'image').length
        result.documents.push(pictureOf(media, item.mediaId, n, item.name))
        continue
      }
      const name = safeFileName(item.name ?? 'file')
      result.parts.push({
        kind: 'document',
        mediaId: item.mediaId,
        name,
        contentType: stored.contentType,
        size: stored.size,
      })
      result.documents.push(
        documentOf(media, {
          ...{ mediaId: item.mediaId, name },
          ...{ contentType: stored.contentType, size: stored.size },
        }),
      )
      continue
    }
    const { agentId } = item.workspace
    if (!knownAgents.includes(agentId))
      throw new HttpError(400, 'bad_request', 'Couldn’t find that agent.')
    if (!workspaces)
      throw new HttpError(409, 'workspace_unavailable', 'Workspaces aren’t available.')
    let segments: string[]
    try {
      segments = parseRelativePath(item.workspace.path)
      if (segments.length === 0) throw new WorkspaceError(400, 'bad_path', 'That path is a folder.')
      assertAllowedSegments(segments, 'read')
      const expectedRoot = item.workspace.root
      const workspace = await workspaces.open(agentId, undefined, (current) => {
        if (expectedRoot !== undefined && expectedRoot !== current)
          throw new WorkspaceError(
            409,
            'workspace_changed',
            'This agent’s workspace changed since it was shown: pick the file again.',
            { root: current },
          )
      })
      const entry = (await workspace.list(segments.slice(0, -1).join('/'))).find(
        (candidate) => candidate.name === segments[segments.length - 1],
      )
      if (entry?.kind !== 'file')
        throw new WorkspaceError(404, 'not_found', 'That workspace file doesn’t exist.')
    } catch (error) {
      if (error instanceof WorkspaceError)
        throw new HttpError(error.status, error.code, error.message, error.details)
      throw error
    }
    const path = segments.join('/')
    if (seenReferences.has(`${agentId}\0${path}`)) continue
    seenReferences.add(`${agentId}\0${path}`)
    result.parts.push({ kind: 'workspace', agentId, path })
    result.references.push({ agentId, path })
  }
  return result
}

const documentOf = (
  media: MediaStore | undefined,
  file: Omit<AttachedDocument, 'load'>,
): AttachedDocument => ({
  ...file,
  load() {
    const bytes = media?.read(file.mediaId)?.bytes
    if (!bytes) throw new Error('Score no longer has it')
    return bytes
  },
})

const pictureOf = (media: MediaStore | undefined, mediaId: string, n: number, name?: string) => {
  const { contentType, size } = media?.info(mediaId) ?? { contentType: 'image/png', size: 0 }
  const file = { mediaId, name: pictureName(name, contentType, n), contentType, size }
  return documentOf(media, { ...file, picture: true })
}

/** The files of a stored message, to hand to one more agent. */
export function attachedOf(
  parts: readonly MessagePart[],
  media: MediaStore | undefined,
): Pick<ResolvedAttachments, 'documents' | 'references'> {
  let pictures = 0
  return {
    documents: parts.flatMap((part) => {
      if (part.kind === 'image') {
        const name = part.saved?.[0]?.path.split('/').pop() ?? part.missed?.[0]?.name
        return [pictureOf(media, part.mediaId, ++pictures, name)]
      }
      if (part.kind !== 'document') return []
      const { mediaId, name, contentType, size } = part
      return [documentOf(media, { mediaId, name, contentType, size })]
    }),
    references: parts.flatMap((part) =>
      part.kind === 'workspace' ? [{ agentId: part.agentId, path: part.path }] : [],
    ),
  }
}
