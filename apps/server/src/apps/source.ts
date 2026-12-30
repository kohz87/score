import { posix } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { APP_HTML_MAX_BYTES, AgentIdSchema, type AppVersionRequest } from '@score/contract'
import { z } from 'zod'
import type { ScoreDb } from '../db/index.ts'
import { typedBlockOf } from '../domain/exchanges/typed-pages.ts'
import { messageFromRow } from '../domain/rooms-messages.ts'
import { HttpError } from '../errors.ts'
import type { MediaStore } from '../media/store.ts'
import type { AgentWorkspaces } from '../workspace/agent-workspace.ts'
import { WorkspaceError } from '../workspace/policy.ts'
import { etagOf } from '../workspace/workspace-content.ts'
import { nameOfFile, nameOfTitle } from './names.ts'

/**
 * The page an app is made from (RT.U3-3). Score reads it itself, where the message has it and by the way the panel reads it;
 * a request only says which one.
 */
export interface Source {
  html: string
  /** The name of the file, as an app would have it. */
  name: string
  /** The agent to ask for changes; null when the chat has none, or more than one. */
  maker: string | null
}
export interface SourceDeps {
  db: ScoreDb
  media: MediaStore | undefined
  workspaces: AgentWorkspaces
}

const ONLY_PAGES = 'Only an HTML page can become an app.'
const refused = (message: string) => new HttpError(415, 'unsupported', message)

const BEFORE_THE_ROOT = /\s+|<!--[\s\S]*?-->|<\?[^>]*>|<!doctype\s+svg\b[^>[]*(?:\[[^\]]*\]\s*)?>/iy
/** Whether the text is a drawing, whatever its file is called. */
function isDrawing(text: string): boolean {
  let at = 0
  for (;;) {
    BEFORE_THE_ROOT.lastIndex = at
    if (!BEFORE_THE_ROOT.test(text)) break
    at = BEFORE_THE_ROOT.lastIndex
  }
  return /^<svg[\s/>]/i.test(text.slice(at, at + 5))
}

/** The text of a page, from which the same bytes come out again. */
export function pageOf(bytes: Uint8Array): string {
  if (bytes.length > APP_HTML_MAX_BYTES)
    throw new HttpError(413, 'payload_too_large', 'This page is larger than 2 MB.')
  // The database gives no text back that has one.
  if (bytes.includes(0)) throw refused(ONLY_PAGES)
  let html: string
  try {
    html = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
  } catch {
    throw refused('This page isn’t written in UTF-8, so Score can’t read it.')
  }
  if (html.trim() === '') throw refused('This page is empty.')
  if (isDrawing(html)) throw refused(ONLY_PAGES)
  return html
}

/** The message, for whoever may read it, by the rule of `typedBlockOf`. */
function messageOf(sqlite: DatabaseSync, roomId: string, messageId: string) {
  const row = sqlite
    .prepare(
      `SELECT m.* FROM messages m JOIN rooms r ON r.id = m.room_id
       WHERE m.id = ? AND m.room_id = ? AND (m.deleted_at IS NULL
         OR m.version_id IN (SELECT id FROM room_versions WHERE room_id = m.room_id)) AND (m.job_id IS NULL
         OR m.job_id IN (SELECT id FROM jobs WHERE room_id = m.room_id AND deleted_at IS NULL))`,
    )
    .get(messageId, roomId)
  if (row === undefined) throw new HttpError(404, 'not_found', 'This message isn’t there any more.')
  return messageFromRow(row)
}

const RoomAgents = z.object({
  lead: AgentIdSchema.nullable(),
  members: z.string().transform((text) => z.array(AgentIdSchema).parse(JSON.parse(text))),
})
function agentOfRoom(sqlite: DatabaseSync, roomId: string): string | null {
  const { lead, members } = RoomAgents.parse(
    sqlite.prepare('SELECT lead_agent_id AS lead, members FROM rooms WHERE id = ?').get(roomId),
  )
  return lead ?? (members.length === 1 ? members[0]! : null)
}

async function fileOf(
  workspaces: AgentWorkspaces,
  { agentId, path, folder }: { agentId: string; path: string; folder?: string | undefined },
) {
  try {
    const workspace = await (folder === undefined
      ? workspaces.open(agentId)
      : workspaces.openNamed(agentId, folder))
    // As a download: the panel shows text of at most 1 MB, and this gives the bytes.
    const file = await workspace.read(path, { download: true })
    if (file.kind !== 'download') throw refused(ONLY_PAGES)
    return file.bytes
  } catch (error) {
    if (error instanceof WorkspaceError)
      throw new HttpError(error.status, error.code, error.message, error.details)
    throw error
  }
}

export async function readSource(
  { db, media, workspaces }: SourceDeps,
  { roomId, messageId, file, etag }: AppVersionRequest,
): Promise<Source> {
  const { message, agent } = db.read((sqlite) => ({
    message: messageOf(sqlite, roomId, messageId),
    agent: agentOfRoom(sqlite, roomId),
  }))
  const { author } = message
  const by = author.kind === 'agent' ? author.agentId : null

  if (file.kind === 'workspace') {
    if (!/\.html?$/i.test(file.path)) throw refused(ONLY_PAGES)
    const bytes = await fileOf(workspaces, file)
    if (etag !== etagOf(bytes))
      throw new HttpError(
        412,
        'precondition_failed',
        'The page changed after you opened it. Open it again, then save it.',
      )
    const name = nameOfFile(posix.basename(file.path))
    return { html: pageOf(bytes), name, maker: by ?? file.agentId }
  }
  if (file.kind === 'document') {
    const part = message.parts.find(
      (one) => one.kind === 'document' && one.mediaId === file.mediaId,
    )
    const stored = part && media?.read(file.mediaId)
    if (!stored || part.kind !== 'document')
      throw new HttpError(404, 'not_found', 'Couldn’t find that file in this message.')
    if (stored.contentType !== 'text/html') throw refused(ONLY_PAGES)
    return { html: pageOf(stored.bytes), name: nameOfFile(part.name), maker: by ?? agent }
  }
  const { kind, code, title } = db.read((sqlite) => typedBlockOf(sqlite, messageId, file.block))
  if (kind !== 'page') throw refused(ONLY_PAGES)
  // A title is no file name: its dashes are its own.
  return { html: pageOf(Buffer.from(code)), name: nameOfTitle(title), maker: by ?? agent }
}
