import { MAX_REMEMBERED_IDS } from './note.ts'
import { createNotes, isHarmless, kindName } from './unknown-record.ts'

/**
 * Items of a type Score doesn't know (decision 255). One costs the answer unless it is plainly harmless; when it
 * began and never ended; and when no message of the agent came after it, for Codex never says which message is the final one,
 * so it could have been a new kind of that. Otherwise the person is told its name.
 */
export function createCodexUnknown() {
  const open = new Set<string>()
  const { unknown, notice, all } = createNotes('Codex')
  /** The type of the last one after which the agent hasn't spoken. */
  let unanswered: string | null = null
  return {
    notes: all,
    /** Another model than the one that was asked for is the person's business; the rest is for the log. */
    notice: (message: string) => notice(message, message.startsWith('model rerouted: ')),
    ownBytes: () => [...open].reduce((sum, id) => sum + Buffer.byteLength(id), 0),
    /** Why it costs the answer, or null. */
    item(id: string, phase: string, item: { type: string }): string | null {
      const over = phase === 'item.completed'
      if (over) open.delete(id)
      else open.add(id)
      unanswered = item.type
      if (!isHarmless(item, over) || open.size > MAX_REMEMBERED_IDS) return lossOf(item.type)
      unknown(item.type)
      return null
    },
    spoke(): void {
      unanswered = null
    },
    /** At the end of the turn. */
    end: (): string | null =>
      unanswered !== null
        ? lossOf(unanswered)
        : open.size > 0
          ? 'Codex began something Score doesn’t know and didn’t say how it ended'
          : null,
  }
}
export const lossOf = (type: string) =>
  `Codex sent a record Score could not validate (${kindName(type)})`
