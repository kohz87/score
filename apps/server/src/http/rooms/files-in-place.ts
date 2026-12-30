import { randomUUID } from 'node:crypto'
import type { FastifyBaseLogger } from 'fastify'
import { storeParts } from '../../domain/not-in-room.ts'
import { messageFromRow } from '../../domain/rooms.ts'
import { isInPlace, turnFiles, type StartingTurn } from '../../domain/turn-pictures.ts'
import { attachedOf } from '../message-attachments.ts'
import { attachmentsFor, withCopies, type GivenFiles } from './attachments-for.ts'
import type { RoomRouteDeps } from './context.ts'

type Deps = Pick<RoomRouteDeps, 'db' | 'ingest' | 'media' | 'workspaces'> & {
  clock: (() => number) | undefined
  log: Pick<FastifyBaseLogger, 'info'>
}

/**
 * As a coding agent's turn starts: the files of its messages that don't lie where it works are saved there. Its room got another
 * folder while it waited, a file went, it is tried again elsewhere, or the message is from before pictures were given (decision
 * 271). The turn has begun by then, so nothing is written for one that is refused.
 */
export async function filesInPlace(deps: Deps, turn: StartingTurn): Promise<void> {
  const { db, media, ingest, clock = Date.now } = deps
  const { turnId, agentId, folder } = turn
  const { away, messages } = db.read((sqlite) => {
    const away = turnFiles(sqlite, turnId).filter((file) => !isInPlace(file))
    const messages = [...new Set(away.map(({ messageId }) => messageId))].map((id) =>
      messageFromRow(sqlite.prepare('SELECT * FROM messages WHERE id = ?').get(id)),
    )
    return { away, messages }
  })
  if (away.length === 0) return
  const day = new Date(clock()).toISOString().slice(0, 10)
  const given = new Map<string, GivenFiles>()
  for (const { id, parts } of messages) {
    const documents = attachedOf(parts, media).documents.filter(({ mediaId }) =>
      away.some((one) => one.messageId === id && one.mediaId === mediaId),
    )
    const files = { documents, references: [] }
    given.set(id, await attachmentsFor(deps, agentId, files, day, () => ({ path: folder })))
  }
  await ingest.submit({
    ...{ source: 'rooms', identity: randomUUID() },
    apply: ({ sqlite, now }) =>
      [...given].flatMap(([id, made]) => {
        const message = messageFromRow(
          sqlite.prepare('SELECT * FROM messages WHERE id = ?').get(id),
        )
        const parts = message.parts.map((part) => withCopies(part, made))
        return storeParts(sqlite, message, parts, now)
      }),
  })
}
