import type { DatabaseSync } from 'node:sqlite'
import { CodeReviewSchema, FolderRefSchema, type CodeReview, type FolderRef } from '@score/contract'
import { z } from 'zod'

// The rows of `code_reviews` (RT.U4-6).

const Row = z.object({
  ...{ id: z.string(), folder: z.string(), ref: FolderRefSchema, branch: z.string() },
  ...{ base: z.string(), commit_id: z.string(), reviewer: z.string(), at: z.string() },
  ...{ room_id: z.string().nullable(), message_id: z.string().nullable() },
  state: CodeReviewSchema.shape.state,
})
export type ReviewRow = z.infer<typeof Row>
export type ReviewState = ReviewRow['state']

export function insertReview(sqlite: DatabaseSync, row: ReviewRow): void {
  sqlite
    .prepare(
      `INSERT INTO code_reviews (id, folder, ref, branch, base, commit_id, reviewer, room_id, message_id, state, at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      ...[row.id, row.folder, row.ref, row.branch, row.base, row.commit_id, row.reviewer],
      ...[row.room_id, row.message_id, row.state, row.at],
    )
}

/** The same work, still under way. */
export const isAsked = (
  sqlite: DatabaseSync,
  {
    folder,
    base,
    commit_id,
    reviewer,
  }: Pick<ReviewRow, 'folder' | 'base' | 'commit_id' | 'reviewer'>,
): boolean =>
  sqlite
    .prepare(
      `SELECT 1 FROM code_reviews WHERE folder = ? AND base = ? AND commit_id = ? AND reviewer = ?
         AND state IN ('asked', 'reading')`,
    )
    .get(folder, base, commit_id, reviewer) !== undefined

/** A failed one too: the person can let the agent try again in the chat. */
export const notAnswered = (sqlite: DatabaseSync): ReviewRow[] =>
  sqlite
    .prepare("SELECT * FROM code_reviews WHERE state != 'answered' AND message_id IS NOT NULL")
    .all()
    .map((row) => Row.parse(row))

/** False: it was so already, or it is answered, which is the end. */
export const markReview = (sqlite: DatabaseSync, id: string, state: ReviewState): boolean =>
  sqlite
    .prepare("UPDATE code_reviews SET state = ?1 WHERE id = ?2 AND state NOT IN (?1, 'answered')")
    .run(state, id).changes === 1

/** The newest first. `ref`: the one the page has open. */
export const reviewsOf = (sqlite: DatabaseSync, key: string, ref: FolderRef): CodeReview[] =>
  sqlite
    .prepare('SELECT * FROM code_reviews WHERE folder = ? ORDER BY at DESC, rowid DESC')
    .all(key)
    .map((found) => {
      const row = Row.parse(found)
      return CodeReviewSchema.parse({
        ...{ id: row.id, folder: ref, branch: row.branch, base: row.base },
        ...{ commitId: row.commit_id, reviewer: row.reviewer, state: row.state, at: row.at },
        ...{ roomId: row.room_id, messageId: row.message_id },
      })
    })
