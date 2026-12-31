import type { DatabaseSync } from 'node:sqlite'
import { redact, redactBounded } from '../redact.ts'
import { chargeObservation } from './orchestration/ops-storage.ts'
import { newestPart } from './reply-parts.ts'
import { tailBytes } from './watch-output.ts'

// What a step of a reply gave back. The message and its events carry the first 500 bytes; a longer one is kept apart, up to
// 16 KB, and read when a person opens the step.

export const STEP_RESULT_BYTES = 16 * 1024
/** What the message shows of it (`activityParts`). */
export const RESULT_PREVIEW_BYTES = 500
/** Room for the line that stands where the middle was cut out. */
const MARK_BYTES = 64

/** Keys go before the cut: half a key has no shape. The start and the end stay, for an error is often said last. */
export function keptResult(text: string): string {
  const safe = redact(text)
  const size = Buffer.byteLength(safe)
  if (size <= STEP_RESULT_BYTES) return safe
  const half = (STEP_RESULT_BYTES - MARK_BYTES) / 2
  const head = headBytes(safe, half)
  // At least as many UTF-16 units as bytes wanted: the rest of a huge output is not walked.
  const tail = tailBytes(safe.slice(-half).replace(/^[\uDC00-\uDFFF]/, ''), half).text
  const left = size - Buffer.byteLength(head) - Buffer.byteLength(tail)
  return `${head}\n[… ${left} bytes left out …]\n${tail}`
}

function headBytes(text: string, bytes: number): string {
  const whole = Buffer.from(text.slice(0, bytes))
  let end = Math.min(bytes, whole.length)
  // Never through a character: a byte 10xxxxxx goes on with the one before it.
  while (end < whole.length && (whole[end]! & 0xc0) === 0x80) end--
  return whole
    .subarray(0, end)
    .toString()
    .replace(/\uFFFD$/, '')
}

/** The beginning, for `tool_calls.result_preview`. */
export const resultPreview = (text: string): string => redactBounded(text, 2000).slice(0, 500)

/**
 * Keeps a result that is longer than its preview. Inside the caller's write, after the step's own row. A run of an
 * orchestration pays for it from its allowance; without room for it, only the beginning is kept.
 */
export function keepResult(sqlite: DatabaseSync, runId: string, seq: number, text: string): void {
  if (Buffer.byteLength(text) <= RESULT_PREVIEW_BYTES) return
  const kept = keptResult(text)
  const size = Buffer.byteLength(kept)
  if (size <= RESULT_PREVIEW_BYTES || !chargeObservation(sqlite, runId, size + 64)) return
  sqlite
    .prepare(
      `INSERT INTO tool_results (run_id, seq, text) VALUES (?, ?, ?)
       ON CONFLICT (run_id, seq) DO UPDATE SET text = excluded.text`,
    )
    .run(runId, seq, kept)
}

/** What is kept of one step of a message that is still there; null when there is nothing more than the message shows. */
export function readResult(
  sqlite: DatabaseSync,
  roomId: string,
  messageId: string,
  seq: number,
): string | null {
  const row = sqlite
    .prepare(
      `SELECT t.text FROM message_runs r
         JOIN messages m ON m.id = ? AND m.deleted_at IS NULL
         JOIN tool_results t ON t.run_id = r.run_id
       WHERE r.room_id = ? AND r.message_id = ? AND t.seq = ?`,
    )
    .get(messageId, roomId, newestPart(sqlite, messageId), seq) as { text: string } | undefined
  // Again on the way out: a key Score learned of later is known now.
  return row ? redact(row.text) : null
}
