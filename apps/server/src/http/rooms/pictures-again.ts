import type { FastifyBaseLogger } from 'fastify'
import type { DatabaseSync } from 'node:sqlite'
import { roomMembers } from '../../domain/exchanges/actions.ts'
import { storeParts } from '../../domain/not-in-room.ts'
import { messageFromRow } from '../../domain/rooms.ts'
import { turnFolder } from '../../domain/turn-folder.ts'
import { sortOut, turnPictures } from '../../domain/turn-pictures.ts'
import { isCodingId } from '../../engines/engine-of.ts'
import type { DomainEventDraft } from '../../hub/ingest.ts'
import { attachedOf } from '../message-attachments.ts'
import { attachmentsFor, withCopies, type GivenFiles } from './attachments-for.ts'
import type { RoomRouteDeps } from './context.ts'

type Deps = Pick<RoomRouteDeps, 'db' | 'clock' | 'media' | 'workspaces'> & {
  log: Pick<FastifyBaseLogger, 'info'>
}
export interface PicturesAgain {
  /** For the end of what the agent is told. */
  note: string
  store(sqlite: DatabaseSync, now: string): DomainEventDraft[]
}
const NOTHING: PicturesAgain = { note: '', store: () => [] }

/**
 * Before a reply is tried again: the pictures of its message that the coding agent has no file of where it would work now. Such a
 * message is from before they were given (decision 271), was answered by another engine then, or its room has another folder now.
 */
export async function picturesAgain(
  deps: Deps,
  roomId: string,
  replyId: string,
): Promise<PicturesAgain> {
  const { db, media } = deps
  const found = db.read((sqlite) => {
    const turn = sqlite
      .prepare(
        `SELECT turn_id AS turnId, agent_id AS agentId FROM message_runs
         WHERE message_id = ? AND room_id = ? AND state NOT IN ('pending', 'active')`,
      )
      .get(replyId, roomId) as { turnId: string; agentId: string } | undefined
    if (!turn || !isCodingId(sqlite, turn.agentId)) return null
    if (!roomMembers(sqlite, roomId).includes(turn.agentId)) return null
    const { missed } = sortOut(turnPictures(sqlite, turn.turnId, { again: true }))
    const messages = [...new Set(missed.map(({ messageId }) => messageId))].map((id) =>
      messageFromRow(sqlite.prepare('SELECT * FROM messages WHERE id = ?').get(id)),
    )
    return { agentId: turn.agentId, missed, messages }
  })
  if (!found || found.missed.length === 0) return NOTHING
  const { agentId } = found
  const day = new Date(deps.clock()).toISOString().slice(0, 10)
  const given = new Map<string, GivenFiles>()
  for (const { id: messageId, parts } of found.messages) {
    const documents = attachedOf(parts, media).documents.filter(({ mediaId }) =>
      found.missed.some((one) => one.messageId === messageId && one.mediaId === mediaId),
    )
    const files = { documents, references: [] }
    const made = await attachmentsFor(deps, agentId, files, day, (sqlite) =>
      turnFolder(sqlite, { agentId, roomId, messageId }),
    )
    given.set(messageId, made)
  }
  return {
    note: [...given.values()].map(({ note }) => note).join(''),
    store: (sqlite, now) =>
      [...given].flatMap(([id, made]) => {
        const row = sqlite
          .prepare('SELECT * FROM messages WHERE id = ? AND deleted_at IS NULL')
          .get(id)
        if (row === undefined) return []
        const message = messageFromRow(row)
        return storeParts(
          sqlite,
          message,
          message.parts.map((part) => withCopies(part, made)),
          now,
        )
      }),
  }
}
