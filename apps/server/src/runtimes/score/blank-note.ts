import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { liveActivityDraft } from '../../domain/message-runs-cards.ts'
import { factOf } from '../../knowledge/memory/lines.ts'
import type { DomainEventDraft } from '../../hub/ingest.ts'
import { MEMORY_STEP, notedIn } from '../coding/memory/step.ts'
import { stepOf } from './tool-views.ts'
import { REMEMBER_TOOL } from './tools/names.ts'

// A fact that the agent wrote is forgotten: then its text may not live on in the call that wrote it, or the agent would read it
// there and note it again. This is the only change to a transcript there is (invariant R4-5f). What the agent said about
// it in words of its own stays.

const DELETED = '[deleted]'
/** A step's text is stored up to here (`translate-events.ts`): of a longer one the fact can't be told any more. */
const WHOLE_BYTES = 2_000

const EntrySchema = z.object({
  session_id: z.string(),
  seq: z.int(),
  run_id: z.string(),
  step: z.int(),
  parts: z.string(),
})
/** Loose: whatever else a part has is written back as it was. */
const PartsSchema = z.array(z.looseObject({ kind: z.string() }))
const ArgsSchema = z.looseObject({ text: z.string() })
const MessageSchema = z.object({ id: z.string(), room_id: z.string(), parts: z.string() })

/**
 * Blanks the text in every `remember` call of this agent whose fact is `gone`: in the transcript, in the step and in the message
 * that shows the step. By the text, because the same fact asked for twice is one line. In the caller's transaction.
 */
export function blankNote(
  sqlite: DatabaseSync,
  agentId: string,
  gone: (fact: string) => boolean,
): DomainEventDraft[] {
  const drafts: DomainEventDraft[] = []
  const entries = sqlite
    .prepare(
      `SELECT session_id, seq, run_id, step, parts FROM score_entries
       WHERE agent_id = ? AND role = 'assistant' AND step IS NOT NULL AND instr(parts, ?) > 0`,
    )
    .all(agentId, JSON.stringify(REMEMBER_TOOL))
  for (const row of entries) {
    const { session_id, seq, run_id: runId, step, parts: stored } = EntrySchema.parse(row)
    const parts = PartsSchema.parse(JSON.parse(stored))
    const blanked: { call: number; preview: string }[] = []
    for (const [index, part] of parts.filter(({ kind }) => kind === 'tool_call').entries()) {
      const args = ArgsSchema.safeParse(part['args'])
      if (part['name'] !== REMEMBER_TOOL || !args.success || !gone(factOf(args.data.text))) continue
      const left = { ...(part['args'] as object), text: DELETED }
      part['args'] = left
      blanked.push({ call: index + 1, preview: JSON.stringify(left) })
    }
    if (blanked.length === 0) continue
    sqlite
      .prepare(
        'UPDATE score_entries SET parts = ? WHERE agent_id = ? AND session_id = ? AND seq = ?',
      )
      .run(JSON.stringify(parts), agentId, session_id, seq)
    const steps = blanked.map(({ call, preview }) => ({ ...stepOf({ step, call }), preview }))
    for (const { seq: place, preview } of steps)
      sqlite
        .prepare('UPDATE tool_calls SET preview = ? WHERE run_id = ? AND seq = ? AND tool = ?')
        .run(preview, runId, place, REMEMBER_TOOL)
    drafts.push(...blankMessage(sqlite, runId, steps), ...liveActivityDraft(sqlite, runId))
  }
  return [...drafts, ...blankSteps(sqlite, agentId, gone)]
}

const StepRow = z.object({
  run_id: z.string(),
  seq: z.int(),
  call_id: z.string(),
  preview: z.string(),
})
/**
 * The same for a coding program, of which Score has the steps only: what stands in the program's own files stays there. One that was
 * cut is blanked whatever it said.
 */
function blankSteps(
  sqlite: DatabaseSync,
  agentId: string,
  gone: (fact: string) => boolean,
): DomainEventDraft[] {
  const rows = sqlite
    .prepare(
      `SELECT t.run_id, t.seq, t.call_id, t.preview FROM tool_calls t JOIN runs r ON r.id = t.run_id
       WHERE r.profile = ? AND r.runtime IN ('claude-code', 'codex') AND t.tool = ? AND t.call_id IS NOT NULL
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

/** The steps are copied into the reply when it ends (`completeRunMessage`). */
function blankMessage(
  sqlite: DatabaseSync,
  runId: string,
  steps: readonly { callId: string; preview: string }[],
  tool = REMEMBER_TOOL,
): DomainEventDraft[] {
  const found = sqlite
    .prepare(
      `SELECT m.id, m.room_id, m.parts FROM message_runs r JOIN messages m ON m.id = r.message_id
       WHERE r.run_id = ? AND m.deleted_at IS NULL`,
    )
    .get(runId)
  if (!found) return []
  const { id: messageId, room_id: roomId, parts: stored } = MessageSchema.parse(found)
  const parts = PartsSchema.parse(JSON.parse(stored))
  let changed = false
  for (const part of parts) {
    const step = steps.find(({ callId }) => callId === part['callId'])
    if (part.kind !== 'tool' || part['tool'] !== tool || !step) continue
    part['args'] = step.preview
    changed = true
  }
  if (!changed) return []
  sqlite.prepare('UPDATE messages SET parts = ? WHERE id = ?').run(JSON.stringify(parts), messageId)
  // The hub checks every event against the contract before it stores it.
  const shown = parts as unknown as Extract<
    DomainEventDraft,
    { type: 'message.created' }
  >['data']['parts']
  return [{ type: 'message.updated', data: { roomId, messageId, parts: shown } }]
}
