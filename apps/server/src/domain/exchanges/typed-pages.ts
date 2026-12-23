import type { DatabaseSync } from 'node:sqlite'
import {
  typedBlockKind,
  typedBlocks,
  typedBlockTitle,
  type ChatPage,
  type TypedBlockAnswer,
} from '@score/contract'
import { HttpError } from '../../errors.ts'
import { MAX_TEXT_BYTES } from '../../workspace/workspace-types.ts'
import { messageFromRow } from '../rooms-messages.ts'

// Pages and drawings that stand in a message as code blocks (RT.U1-21). Nothing is stored for them: a block is found by its
// number with the function the web counts with.

/** Messages looked at in one job, and pages listed of it: the newest. */
const MESSAGES = 200
export const JOB_PAGES = 100

/** Exactly the words of the index `messages_typed_pages` (0131). */
const MAY_HOLD_ONE = `(instr(parts, '\`\`\`') > 0 OR instr(parts, '~~~') > 0) AND instr(lower(parts), 'htm') > 0`

/** The pages the agents of these jobs typed, newest first. */
export function typedPages(sqlite: DatabaseSync, scope: readonly string[]): ChatPage[] {
  const read = sqlite.prepare(
    `SELECT * FROM messages INDEXED BY messages_typed_pages
     WHERE job_id = ? AND author_kind = 'agent' AND deleted_at IS NULL AND ${MAY_HOLD_ONE}
     ORDER BY created_at DESC, id DESC LIMIT ?`,
  )
  return scope
    .flatMap((jobId) => read.all(jobId, MESSAGES))
    .flatMap((row): ChatPage[] => {
      const { id, author, parts, createdAt, streaming } = messageFromRow(row)
      // A page that is still being written comes when it is done.
      if (author.kind !== 'agent' || streaming) return []
      return typedBlocks(parts)
        .filter(({ language }) => typedBlockKind(language) === 'page')
        .map(({ n, code }) => ({
          ...{ messageId: id, block: n, agentId: author.agentId },
          ...{ title: typedBlockTitle('page', code), at: createdAt },
        }))
        .reverse()
    })
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, JOB_PAGES)
}

/** One page or drawing of a message that a person can still read in its chat; anything else is refused. */
export function typedBlockOf(
  sqlite: DatabaseSync,
  messageId: string,
  block: number,
): TypedBlockAnswer {
  // As the chat's own read: a deleted job's messages are gone with it.
  const row = sqlite
    .prepare(
      `SELECT m.* FROM messages m JOIN rooms r ON r.id = m.room_id
       WHERE m.id = ? AND m.deleted_at IS NULL AND (m.job_id IS NULL
         OR m.job_id IN (SELECT id FROM jobs WHERE room_id = m.room_id AND deleted_at IS NULL))`,
    )
    .get(messageId)
  const message = row === undefined ? null : messageFromRow(row)
  if (!message) throw new HttpError(404, 'not_found', 'This message isn’t there any more.')
  if (message.streaming)
    throw new HttpError(
      409,
      'conflict',
      'This reply is still being written. Try again when it is done.',
    )
  const found = typedBlocks(message.parts).find(({ n }) => n === block)
  if (!found) throw new HttpError(404, 'not_found', 'This message has no such block.')
  const kind = typedBlockKind(found.language)
  if (kind === null)
    throw new HttpError(415, 'unsupported', 'Only HTML and SVG blocks can be shown as a page.')
  if (Buffer.byteLength(found.code) > MAX_TEXT_BYTES)
    throw new HttpError(413, 'too_large', 'This block is too large to show.')
  const { author } = message
  return {
    ...{ messageId, block, kind, code: found.code, title: typedBlockTitle(kind, found.code) },
    agentId: author.kind === 'agent' ? author.agentId : null,
  }
}
