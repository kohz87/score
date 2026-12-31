import type { MessagePart } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { redact } from '../redact.ts'
import { olderParts } from './reply-parts.ts'

// What a finished turn said, for whoever has room for only so much of it (docs/DECISIONS.md, "A reply goes on below"). Its last reply is
// the answer. What stands above a message that the agent read meanwhile goes in front of it as far as there is room, never in its place.

export interface SaidReply {
  /** The turn's last reply; when nothing followed the last message it read, the newest words above that. */
  last: string
  /** What it wrote before; empty for nearly every turn. */
  above: string
}

export const LEFT_OUT = '[The start was left out.]'
const GAP = '\n\n'
export const MARK_ROOM = LEFT_OUT.length + GAP.length

const wordsOf = (parts: readonly MessagePart[]): string =>
  parts.flatMap((part) => (part.kind === 'text' ? [redact(part.text)] : [])).join('\n')

/** Every message of the reply that has words, oldest first, and `last` behind them: the words that the turn ended with, without keys. */
export function saidParts(sqlite: DatabaseSync, messageId: string, last: string): string[] {
  const older = olderParts(sqlite, messageId).map(({ parts }) => wordsOf(parts).trimEnd())
  const end = last.trim()
  if (end !== '') {
    // The program's last words may stand above the message that it read after them.
    const before = older.at(-1) ?? ''
    const rest = before.slice(0, before.length - end.length)
    if (before.endsWith(end) && (rest === '' || rest.endsWith('\n')))
      older.splice(-1, 1, rest.trimEnd())
    older.push(last)
  }
  return older.filter((words) => words.trim() !== '')
}
export function saidReply(sqlite: DatabaseSync, messageId: string, last: string): SaidReply {
  const parts = saidParts(sqlite, messageId, last)
  return { last: parts.at(-1) ?? last, above: parts.slice(0, -1).join(GAP) }
}

/** The end of the text, from the beginning of a word, that is no larger than this. */
function endOf(text: string, room: number, sizeOf: (text: string) => number): string {
  const kept: string[] = []
  let size = 0
  for (const letter of Array.from(text).reverse()) {
    size += sizeOf(letter)
    if (size > room) break
    kept.push(letter)
  }
  const end = kept.reverse().join('')
  return end.length === text.length ? text : end.replace(/^\S*\s+/, '')
}

/**
 * Both in one text of about `max`. The last reply is never cut here: whoever has a limit for it cuts it first, as they would without
 * anything above. A mark says that the start was left out; it alone may go over `max` (`MARK_ROOM`), so that it is never missing.
 */
export function fitReply(
  { last, above }: SaidReply,
  max: number,
  sizeOf: (text: string) => number = (text) => text.length,
): string {
  if (above === '') return last
  const whole = [above, last].filter(Boolean).join(GAP)
  if (sizeOf(whole) <= max) return whole
  const room = max - sizeOf(last) - MARK_ROOM - GAP.length
  const end = room > 0 ? endOf(above, room, sizeOf).trim() : ''
  return [LEFT_OUT, end, last].filter(Boolean).join(GAP)
}

const TAIL_CHARS = 1_000
/** A long text for a place that holds only so much: its beginning, and its end, which says how it went. */
export function bothEnds(text: string, most: number): string {
  if (text.length <= most) return text
  const tail = Math.min(TAIL_CHARS, Math.floor(most / 4))
  // Never half a letter: with `u` these match only one that lost its other half.
  const start = text.slice(0, Math.max(0, most - tail - 10)).replace(/[\u{D800}-\u{DBFF}]$/u, '')
  return `${start}\n[…]\n${text.slice(text.length - tail).replace(/^[\u{DC00}-\u{DFFF}]/u, '')}`
}
