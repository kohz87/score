import type { DatabaseSync } from 'node:sqlite'
import {
  BoardChangeResultSchema,
  BoardUndoResponseSchema,
  type BoardChangeResult,
  type BoardUndoResponse,
} from '@score/contract'
import { z } from 'zod'
import { decodeReceipt, encodeReceipt } from '../../receipt-codec.ts'

// Answers the history can't give again: a change that wasn't applied, and what an undo left as it was. They stand with the
// receipts of requests, which `hub/retire.ts` takes away after a day.

type Kind = 'changes' | 'undo'
const LARGEST = 8 * 1024 * 1024
const route = (kind: Kind, boardId: string) => `/api/boards/${boardId}/${kind}`

export function keepAnswer(
  sqlite: DatabaseSync,
  kind: Kind,
  boardId: string,
  changeId: string,
  answer: BoardChangeResult | BoardUndoResponse,
  now: string,
): void {
  const at = route(kind, boardId)
  sqlite
    .prepare(
      `INSERT INTO request_receipts (key, route, body_sha256, status, response, created_at) VALUES (?, ?, '', 200, ?, ?)`,
    )
    .run(changeId, at, encodeReceipt(JSON.stringify(answer), at), now)
}

function kept<T>(kind: Kind, schema: z.ZodType<T>) {
  return (sqlite: DatabaseSync, boardId: string, changeId: string): T | undefined => {
    const row = sqlite
      .prepare('SELECT response FROM request_receipts WHERE key = ? AND route = ?')
      .get(changeId, route(kind, boardId))
    if (row === undefined) return undefined
    return schema.parse(decodeReceipt(z.string().parse(row['response']), LARGEST))
  }
}
export const keptAnswer = {
  change: kept('changes', BoardChangeResultSchema),
  undo: kept('undo', BoardUndoResponseSchema),
}
