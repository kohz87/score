import type { FastifyBaseLogger } from 'fastify'
import type { DatabaseSync } from 'node:sqlite'
import type { ScoreDb } from '../../db/index.ts'
import { attachmentNote } from '../../domain/attachment-input.ts'
import type { TurnFolder } from '../../domain/turn-folder.ts'
import { isCodingId } from '../../engines/engine-of.ts'
import { folderKey, type AgentWorkspaces } from '../../workspace/agent-workspace.ts'
import type { ResolvedAttachments } from '../message-attachments.ts'

/** A copy of an attached document: `folder` when it isn't in the agent's own folder. */
export interface SavedCopy {
  mediaId: string
  agentId: string
  path: string
  folder?: string
}

/**
 * What an agent is told of the files of a message, with the documents saved in the folder where its turn will run
 * (docs/bugs/v2.md, NEW RF-4): `where` says which, by the rules of `domain/turn-folder.ts`.
 */
export async function attachmentsFor(
  {
    db,
    workspaces,
    log,
  }: {
    db: ScoreDb
    workspaces?: AgentWorkspaces | undefined
    log: Pick<FastifyBaseLogger, 'info'>
  },
  agentId: string,
  files: Pick<ResolvedAttachments, 'documents' | 'references'>,
  day: string,
  where: (sqlite: DatabaseSync) => TurnFolder,
): Promise<{ note: string; notices: string[]; saved: SavedCopy[] }> {
  // Only coding agents ever work in another folder than their own.
  const moves = db.read((sqlite) => isCodingId(sqlite, agentId))
  const folder = moves ? db.read(where) : { path: null }
  const own = moves ? ((await workspaces?.info(agentId))?.root ?? null) : null
  const open = async () => {
    if (!workspaces) throw new Error('workspaces are not available')
    if ('left' in folder) throw new Error('it no longer works in that project')
    const wrote = (event: object) => log.info({ agentId, workspace: event }, 'workspace write')
    return folder.path === null
      ? workspaces.open(agentId, wrote)
      : workspaces.openFolder(folder.path, wrote)
  }
  // Opened now to know its real path; what is wrong with it is said where a file has to be saved.
  const opened = folder.path === null ? null : await open().catch(() => null)
  const root = opened?.root ?? folder.path ?? own
  // In full also at home: the room can get another folder while the message waits (NEW RF-11).
  const inFull = root === null ? null : { root, own }
  const made = await attachmentNote({
    ...{ agentId, documents: files.documents, references: files.references, day, inFull },
    workspace: () => (opened ? Promise.resolve(opened) : open()),
  })
  const at = root === null || root === own ? {} : { folder: folderKey(root) }
  return { ...made, saved: made.saved.map((one) => ({ ...one, agentId, ...at })) }
}

/** The copies of one document, as its part of the message keeps them. */
export const copiesOf = (saved: readonly SavedCopy[], mediaId: string) =>
  saved
    .filter((one) => one.mediaId === mediaId)
    .map(({ agentId, path, folder }) => ({ agentId, path, ...(folder ? { folder } : {}) }))
