import type { MessagePart } from '@score/contract'
import type { FastifyBaseLogger } from 'fastify'
import type { DatabaseSync } from 'node:sqlite'
import type { ScoreDb } from '../../db/index.ts'
import { attachmentNote, type AttachedNote } from '../../domain/attachment-input.ts'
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

export type GivenFiles = Omit<AttachedNote, 'saved'> & {
  agentId: string
  /** As in `SavedCopy`, also where nothing could be saved. */
  folder?: string
  saved: SavedCopy[]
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
): Promise<GivenFiles> {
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
  // Any other gets the pictures of a message with its turn, or none (decision 236).
  const documents = moves ? files.documents : files.documents.filter(({ picture }) => !picture)
  const made = await attachmentNote({
    ...{ agentId, documents, references: files.references, day, inFull, toldLater: moves },
    workspace: () => (opened ? Promise.resolve(opened) : open()),
  })
  const at = root === null || root === own ? {} : { folder: folderKey(root) }
  return { ...made, ...at, agentId, saved: made.saved.map((one) => ({ ...one, agentId, ...at })) }
}

/** A part of the message with what became of its file for this agent: where its copy is, or why there is none. */
export function withCopies<P extends MessagePart>(
  part: P,
  { agentId, saved, missed, folder: here }: GivenFiles,
): P {
  if (part.kind !== 'document' && part.kind !== 'image') return part
  const copies = saved
    .filter((one) => one.mediaId === part.mediaId)
    .map(({ path, folder }) => ({ agentId, path, ...(folder ? { folder } : {}) }))
  const isLost = missed.some((one) => one.mediaId === part.mediaId)
  // One that couldn't be saved here isn't here, whatever was written down before.
  const before = (part.saved ?? []).filter(
    (old) => old.agentId !== agentId || old.folder !== here || !(isLost || copies.some(({ path }) => path === old.path)), // prettier-ignore
  )
  const next: Extract<MessagePart, { kind: 'document' | 'image' }> = { ...part }
  if (copies.length || isLost) next.saved = [...before, ...copies]
  const others = (next.missed ?? []).filter((one) => one.agentId !== agentId)
  const now = missed
    .filter((one) => one.mediaId === part.mediaId)
    .map(({ name, why }) => ({ agentId, name, why }))
  if (copies.length === 0 && now.length === 0) return next as P
  const all = [...others, ...now]
  if (all.length > 0) next.missed = all
  else delete next.missed
  return next as P
}
