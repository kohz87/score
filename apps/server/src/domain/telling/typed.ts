import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { redact } from '../../redact.ts'
import { wordsOn, type Says } from './words.ts'

// What the person typed about Telegram (decision 231), noted in the write that stores the message, task or repeating job, by
// the ways in that only the person has. Many rows stand under their name whose words an agent, an app, a file or Hermes wrote:
// those get no note, and a new way in that forgets it gets none either. Without a note nobody asked.

/** The person wrote this. `given`: what stood in it without them; `own`: what of that was theirs already. */
export interface Typed {
  given?: string | undefined
  own?: string | undefined
}
/** `change`: what they asked to have changed in the task of that id. */
export type TypedKind = 'message' | 'task' | 'change' | 'job'

const RowSchema = z.object({ text: z.string(), says: z.enum(['yes', 'no']), at: z.string() })
export type TypedNote = z.infer<typeof RowSchema>

export function typedNote(sqlite: DatabaseSync, kind: TypedKind, id: string): TypedNote | null {
  const row = sqlite
    .prepare('SELECT text, says, at FROM typed_words WHERE kind = ? AND id = ?')
    .get(kind, id)
  return row === undefined ? null : RowSchema.parse(row)
}

/** In the write that stores `text`. */
export function noteTyped(
  sqlite: DatabaseSync,
  { kind, id }: { kind: TypedKind; id: string },
  text: string,
  { given, own }: Typed,
  now: string,
): void {
  const before = typedNote(sqlite, kind, id)
  const said = wordsOn(text, given, own ?? before?.text)
  if (!said) {
    // A further wish for the same task that doesn't speak of it changes nothing.
    if (before && kind !== 'change')
      sqlite.prepare('DELETE FROM typed_words WHERE kind = ? AND id = ?').run(kind, id)
    return
  }
  const kept = redact(said.text)
  // Another time or title is no new word about it.
  if (before?.text === kept && before.says === said.says && kind !== 'change') return
  sqlite
    .prepare(
      `INSERT INTO typed_words (kind, id, text, says, at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (kind, id) DO UPDATE SET text = excluded.text, says = excluded.says, at = excluded.at`,
    )
    .run(kind, id, kept, said.says, now)
}

/** A note about a text that others may have changed since: a yes counts only while it still stands there. */
export const stillSays = (note: TypedNote, text: string): Says | null =>
  note.says === 'no' ? 'no' : (wordsOn(text, text, note.text)?.says ?? null)

/** One text of a task or a repeating job. */
export const asOne = (title: string, body: string): string => `${title}\n\n${body}`
