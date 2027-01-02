import type { DatabaseSync } from 'node:sqlite'
import {
  drawnBlock,
  drawnTitle,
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

/** What is looked at in one job, the newest first: messages at all, and those that may hold a page, which are read whole. */
export const LOOKED_AT = 1000
export const READ = 200
/** Pages listed of a job. */
export const JOB_PAGES = 100
/** A fence that says HTML, in the stored JSON: wider than `typedBlocks`, so a message without it has no page. */
const PAGE_FENCE = /(?:`{3}|~{3})(?:\s|\\[tf]|\\u000b)*htm/i

/** Exactly the words of the index `messages_typed_pages` (0131). */
const MAY_HOLD_ONE = `(instr(parts, '\`\`\`') > 0 OR instr(parts, '~~~') > 0) AND instr(lower(parts), 'htm') > 0`

/** The pages the agents of these jobs typed, newest first. `more`: there may be older ones, a limit was reached. */
export function typedPages(
  sqlite: DatabaseSync,
  scope: readonly string[],
): { pages: ChatPage[]; more: boolean } {
  const read = sqlite.prepare(
    `SELECT * FROM messages INDEXED BY messages_typed_pages
     WHERE job_id = ? AND author_kind = 'agent' AND deleted_at IS NULL AND ${MAY_HOLD_ONE}
     ORDER BY created_at DESC, id DESC LIMIT ?`,
  )
  const pages: ChatPage[] = []
  let more = false
  for (const jobId of scope) {
    let looked = 0
    let whole = 0
    let listed = 0
    for (const row of read.iterate(jobId, LOOKED_AT + 1)) {
      if (looked === LOOKED_AT || whole === READ || listed > JOB_PAGES) {
        more = true
        break
      }
      looked++
      if (!PAGE_FENCE.test(String(row['parts']))) continue
      whole++
      const found = pagesOf(row)
      listed += found.length
      pages.push(...found)
    }
  }
  pages.sort((a, b) => b.at.localeCompare(a.at))
  return { pages: pages.slice(0, JOB_PAGES), more: more || pages.length > JOB_PAGES }
}

/** The pages of one message, the last first. */
function pagesOf(row: unknown): ChatPage[] {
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
}

/** One page or drawing of a message that a person can still read in its chat; anything else is refused. */
export function typedBlockOf(
  sqlite: DatabaseSync,
  messageId: string,
  block: number,
): TypedBlockAnswer {
  // As the chat's own read: a deleted job's messages are gone with it, and those of an earlier version of the chat, which
  // carry `deleted_at` too, can still be read there (`versionMessages`).
  const row = sqlite
    .prepare(
      `SELECT m.* FROM messages m JOIN rooms r ON r.id = m.room_id
       WHERE m.id = ? AND (m.deleted_at IS NULL
         OR m.version_id IN (SELECT id FROM room_versions WHERE room_id = m.room_id)) AND (m.job_id IS NULL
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
  const kind = drawnBlock(found) ?? typedBlockKind(found.language)
  if (kind === null)
    throw new HttpError(415, 'unsupported', 'Only pages, drawings and diagrams can be shown.')
  if (Buffer.byteLength(found.code) > MAX_TEXT_BYTES)
    throw new HttpError(413, 'too_large', 'This block is too large to show.')
  const { author } = message
  return {
    ...{ messageId, block, kind, code: found.code, title: drawnTitle(kind, found.code) },
    agentId: author.kind === 'agent' ? author.agentId : null,
  }
}
