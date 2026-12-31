import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { liveActivityDraft } from '../../../domain/message-runs-cards.ts'
import { CODING_RUNTIMES_SQL } from '../../../engines/engine-of.ts'
import type { DomainEventDraft } from '../../../hub/ingest.ts'
import { blankMessage, DELETED } from '../../score/blank-note.ts'
import { MEMORY_STEP, notedIn } from './step.ts'

// A note of a coding program is forgotten: the same as `score/blank-note.ts` does for Score's own agents. Of these Score has the steps
// only: what stands in the program's own files stays there.

/** A step's text is stored up to here (`translate-events.ts`): of a longer one the fact can't be told any more. */
const WHOLE_BYTES = 2_000

const StepRow = z.object({
  run_id: z.string(),
  seq: z.int(),
  call_id: z.string(),
  preview: z.string(),
})
/**
 * Blanks the text in every step that shows a note whose fact is `gone`, and in the message with that step. One that was cut is blanked
 * whatever it said. In the caller's transaction.
 */
export function blankSteps(
  sqlite: DatabaseSync,
  agentId: string,
  gone: (fact: string) => boolean,
): DomainEventDraft[] {
  const rows = sqlite
    .prepare(
      `SELECT t.run_id, t.seq, t.call_id, t.preview FROM tool_calls t JOIN runs r ON r.id = t.run_id
       WHERE r.profile = ? AND r.runtime IN ${CODING_RUNTIMES_SQL} AND t.tool = ? AND t.call_id IS NOT NULL
         AND t.preview IS NOT NULL`,
    )
    .all(agentId, MEMORY_STEP)
    .map((row) => StepRow.parse(row))
    .flatMap(({ preview, ...row }) => {
      const noted = notedIn(preview)
      return noted ? [{ ...row, preview, noted }] : []
    })
    .filter(({ preview, noted }) => Buffer.byteLength(preview) > WHOLE_BYTES || gone(noted.fact))
  for (const { run_id: runId, seq, noted } of rows)
    sqlite
      .prepare('UPDATE tool_calls SET preview = ? WHERE run_id = ? AND seq = ?')
      .run(noted.blank(DELETED), runId, seq)
  return [...new Set(rows.map(({ run_id: runId }) => runId))].flatMap((runId) => {
    const steps = rows.filter((row) => row.run_id === runId)
    const calls = steps.map(({ call_id: callId, noted }) => ({
      callId,
      preview: noted.blank(DELETED),
    }))
    return [...blankMessage(sqlite, runId, calls, MEMORY_STEP), ...liveActivityDraft(sqlite, runId)]
  })
}
