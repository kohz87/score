import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'

/** Said by an engine that gives its agents no picture at all. */
export const CANT_SEE = "This agent can't see pictures, so it answered from the text only."
export const CANT_SEE_ANY =
  "This agent can't see pictures, and your message has nothing else in it. Send it again with some text, or to an agent that sees pictures."

const PartsSchema = z
  .string()
  .transform((value) => JSON.parse(value) as unknown)
  .pipe(z.array(z.looseObject({ kind: z.string(), text: z.string().optional() })))

/** Whether the person's messages that a turn answers came with pictures, and with nothing else. */
export function picturesSaidTo(sqlite: DatabaseSync, turnId: string): 'none' | 'some' | 'only' {
  const parts = sqlite
    .prepare(
      `SELECT m.parts FROM message_runs r JOIN messages m ON m.id = r.parent_message_id
         OR m.id IN (SELECT message_id FROM turn_messages WHERE turn_id = r.turn_id)
       WHERE r.turn_id = ? AND r.hop = 0 AND r.purpose IS NULL AND m.author_kind = 'you' AND m.deleted_at IS NULL`,
    )
    .all(turnId)
    .flatMap((row) => PartsSchema.parse(row['parts']))
  if (!parts.some(({ kind }) => kind === 'image')) return 'none'
  return parts.every(({ kind, text }) => kind === 'image' || (kind === 'text' && !text?.trim()))
    ? 'only'
    : 'some'
}
