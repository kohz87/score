import type { DatabaseSync } from 'node:sqlite'
import {
  CodeCommentSchema,
  FolderRefSchema,
  type CodeComment,
  type FolderRef,
} from '@score/contract'
import { z } from 'zod'
import { nameOf } from '../domain/boards/names.ts'
import { oneReplyOf } from './replies.ts'
import { placeOf, type Anchor } from './comment-place.ts'
import type { CodeFolderId } from './events.ts'

// The rows of `line_comments` (RT.U4-6). What was written never changes: only when it was sent and when it was done with.

const Row = z.object({
  ...{ id: z.string(), folder: z.string(), ref: FolderRefSchema, path: z.string() },
  ...{ line: z.int(), line_text: z.string(), lines_before: z.string(), lines_after: z.string() },
  ...{ by_kind: z.enum(['person', 'agent']), by_id: z.string(), text: z.string(), at: z.string() },
  ...{ answer_to: z.string().nullable(), review_id: z.string().nullable() },
  ...{ resolved_at: z.string().nullable(), to_agent: z.string().nullable() },
  ...{ room_id: z.string().nullable(), message_id: z.string().nullable() },
})
export type CommentRow = z.infer<typeof Row>

export const anchorOf = (row: CommentRow): Anchor => ({
  ...{ line: row.line, lineText: row.line_text },
  ...{ before: row.lines_before, after: row.lines_after },
})

/** The message that took it to an agent, or that it is from. */
export interface Sent {
  agentId: string
  roomId: string
  messageId: string
}
export interface NewComment {
  id: string
  path: string
  anchor: Anchor
  by: { kind: 'person' | 'agent'; id: string }
  text: string
  at: string
  answerTo?: string
  reviewId?: string
  sent?: Sent
}

export function insertComment(
  sqlite: DatabaseSync,
  { key, ref }: CodeFolderId,
  comment: NewComment,
): void {
  const { id, path, anchor, by, text, at, answerTo, reviewId, sent } = comment
  sqlite
    .prepare(
      `INSERT INTO line_comments (id, folder, ref, path, line, line_text, lines_before, lines_after,
         by_kind, by_id, text, at, answer_to, review_id, to_agent, room_id, message_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      ...[id, key, ref, path, anchor.line, anchor.lineText, anchor.before, anchor.after],
      ...[by.kind, by.id, text, at, answerTo ?? null, reviewId ?? null],
      ...[sent?.agentId ?? null, sent?.roomId ?? null, sent?.messageId ?? null],
    )
}

export function readComment(sqlite: DatabaseSync, key: string, id: string): CommentRow | undefined {
  const row = sqlite.prepare('SELECT * FROM line_comments WHERE id = ? AND folder = ?').get(id, key)
  return row && Row.parse(row)
}

/** The oldest first. `path` null: those of the whole folder. */
export const commentsOf = (sqlite: DatabaseSync, key: string, path: string | null): CommentRow[] =>
  sqlite
    .prepare(
      `SELECT * FROM line_comments WHERE folder = ?1 ${path === null ? '' : 'AND path = ?2'} ORDER BY at, rowid`,
    )
    .all(...(path === null ? [key] : [key, path]))
    .map((row) => Row.parse(row))

/** False: it went out before. */
export const markSent = (sqlite: DatabaseSync, id: string, sent: Sent): boolean =>
  sqlite
    .prepare(
      'UPDATE line_comments SET to_agent = ?, room_id = ?, message_id = ? WHERE id = ? AND message_id IS NULL',
    )
    .run(sent.agentId, sent.roomId, sent.messageId, id).changes === 1

/** False: it was so already. */
export const markResolved = (sqlite: DatabaseSync, id: string, at: string | null): boolean =>
  sqlite
    .prepare(
      'UPDATE line_comments SET resolved_at = ?1 WHERE id = ?2 AND (resolved_at IS NULL) != (?1 IS NULL)',
    )
    .run(at, id).changes === 1

/** The person's comments with an agent's finished answer that isn't under them yet. */
export const withNewAnswers = (sqlite: DatabaseSync): CommentRow[] =>
  sqlite
    .prepare(
      `SELECT c.* FROM line_comments c WHERE c.by_kind = 'person' AND c.message_id IS NOT NULL
         AND EXISTS (SELECT 1 ${oneReplyOf('c.message_id', 'c.to_agent')}
           AND r.state = 'completed' AND u.status = 'completed'
           AND NOT EXISTS (SELECT 1 FROM line_comments a WHERE a.message_id = r.message_id))`,
    )
    .all()
    .map((row) => Row.parse(row))

export const isStored = (sqlite: DatabaseSync, messageId: string): boolean =>
  sqlite.prepare('SELECT 1 FROM line_comments WHERE message_id = ?').get(messageId) !== undefined

/** `ref`: the one the page has open. `files`: the lines of each path as they are now, null when it can't be read. */
export function shownComments(
  sqlite: DatabaseSync,
  rows: readonly CommentRow[],
  ref: FolderRef,
  files: ReadonlyMap<string, readonly string[] | null>,
): CodeComment[] {
  const named = nameOf(sqlite)
  return rows.map((row) =>
    CodeCommentSchema.parse({
      ...{ id: row.id, folder: ref, path: row.path, lineText: row.line_text },
      ...placeOf(anchorOf(row), files.get(row.path) ?? null),
      by: named({ kind: row.by_kind, id: row.by_id }),
      ...{ text: row.text, at: row.at, answerTo: row.answer_to, resolvedAt: row.resolved_at },
      reviewId: row.review_id,
      sent:
        row.message_id === null
          ? null
          : { agentId: row.to_agent, roomId: row.room_id, messageId: row.message_id },
    }),
  )
}
