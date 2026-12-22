import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'

// RT.R2 sends no pictures to a model. The person is told so with the reply, or instead of one when there is nothing else.

export const PICTURES_NOT_READ =
  "This agent can't read pictures yet, so it answered from the text only."
export const ONLY_PICTURES =
  "This agent can't read pictures yet, and your message has nothing else in it. Send it again with some text."

const PartsSchema = z
  .string()
  .transform((value) => JSON.parse(value) as unknown)
  .pipe(z.array(z.object({ kind: z.string(), text: z.string().optional() })))

/**
 * Whether the person's message that a turn answers has pictures, and whether it has nothing else. Read from the stored
 * message, so an end after a restart knows it too.
 */
export function picturesOf(
  sqlite: DatabaseSync,
  turn: { turnId: string } | { runId: string },
): 'none' | 'some' | 'only' {
  const [column, id] = 'turnId' in turn ? ['turn_id', turn.turnId] : ['run_id', turn.runId]
  const row = sqlite
    .prepare(
      `SELECT m.parts FROM message_runs r JOIN messages m ON m.id = r.parent_message_id
       WHERE r.${column} = ? AND r.hop = 0 AND r.purpose IS NULL AND m.author_kind = 'you'`,
    )
    .get(id) as { parts: string } | undefined
  if (!row) return 'none'
  const parts = PartsSchema.parse(row.parts)
  if (!parts.some(({ kind }) => kind === 'image')) return 'none'
  const blank = ({ kind, text }: (typeof parts)[number]) => kind === 'text' && !text?.trim()
  return parts.every((part) => part.kind === 'image' || blank(part)) ? 'only' : 'some'
}
