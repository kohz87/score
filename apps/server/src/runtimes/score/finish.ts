import type { DatabaseSync } from 'node:sqlite'
import { closeRunApprovals } from '../../domain/approval-runs.ts'
import { readRun, runDraft, runLifecycle } from '../../domain/engine/run-records.ts'
import { completeRunMessage, MessageRunSchema } from '../../domain/message-runs.ts'
import { flushHeld } from '../../domain/message-runs-stream.ts'
import { closeRunQuestions } from '../../domain/questions.ts'
import { endHelpersOf } from './sub-agents/limits.ts'
import { joinsRooms } from '../../domain/room-agents.ts'
import { messageFromRow } from '../../domain/rooms.ts'
import { recordRunResult } from '../../domain/workflows/verdict.ts'
import type { DomainEventDraft, Ingest } from '../../hub/ingest.ts'
import { redact, redactBounded } from '../../redact.ts'
import { SUMMARISED } from './compaction-plan.ts'
import { PICTURES_NOT_READ, picturesOf } from './pictures.ts'
import { setRun, totalsOf } from './run-row.ts'
import { sentenceOf } from './sentences.ts'
import { endUnknown } from './tool-views.ts'
import { addEntry, replyOf, madeSummary } from './transcript.ts'
import { STEP_GAP, type TurnErrorCode } from './types.ts'

export interface RunEnd {
  status: 'completed' | 'failed' | 'cancelled' | 'interrupted'
  /** Null on a failure of Score itself, such as a write that didn't work. */
  code: TurnErrorCode | null
  leftOutTurns: number
  /** Stopped, and a command of it isn't known to have ended. */
  unconfirmed?: boolean
}

const OUTPUT_BYTES = 8192
const STOPPED = 'This run was stopped.'
const STOPPING = 'Stopped. Score is still making sure the last command has ended.'
const OWN_FAULT = 'Something went wrong in Score, so I stopped here. Try again.'

function reasonOf(end: RunEnd): string | null {
  if (end.status === 'completed') return null
  if (end.status === 'cancelled') return end.unconfirmed ? STOPPING : STOPPED
  return end.code === null ? OWN_FAULT : sentenceOf(end.code)
}

/** What people read of a tool that was running when the run ended. */
export const TOOL_CUT: Record<RunEnd['status'], string> = {
  completed: 'Whether this finished is unknown',
  failed: 'The turn ended; whether this finished is unknown',
  cancelled: 'Stopped; whether this finished is unknown',
  interrupted: 'Score restarted; whether this finished is unknown',
}

const leftOut = (turns: number): string | null =>
  turns === 0
    ? null
    : `The ${turns === 1 ? 'oldest turn was' : `${turns} oldest turns were`} left out: this chat is longer than the model can read.`

/** The reply as the chat shows it, with what it still held back; and the events of showing that. */
function shownText(
  sqlite: DatabaseSync,
  runId: string,
  now: string,
): { text: string; drafts: DomainEventDraft[] } {
  const row = sqlite.prepare('SELECT * FROM message_runs WHERE run_id = ?').get(runId)
  if (!row) return { text: '', drafts: [] }
  const mapping = MessageRunSchema.parse(row)
  const drafts = flushHeld(sqlite, mapping, now, { mayBeCut: true })
  const message = sqlite.prepare('SELECT * FROM messages WHERE id = ?').get(mapping.message_id)
  const text = message
    ? messageFromRow(message)
        .parts.map((part) => (part.kind === 'text' ? part.text : ''))
        .join('')
    : ''
  return { text, drafts }
}

/** Whether the run's newest call was never committed: then the chat may show words that the transcript doesn't have. */
const lastCallCut = (sqlite: DatabaseSync, runId: string): boolean => {
  const last = sqlite
    .prepare('SELECT outcome FROM model_calls WHERE run_id = ? ORDER BY n DESC LIMIT 1')
    .get(runId)
  return last !== undefined && last['outcome'] !== 'ok'
}

/** What the chat shows after the steps that are stored; nothing when it can't be told apart. */
function afterReply(shown: string, stored: string): string {
  if (stored.trim() === '') return shown
  // The chat holds the same text with its own redaction.
  const [text, before] = [redact(shown), redact(stored)]
  if (!text.startsWith(before)) return ''
  const rest = text.slice(before.length)
  return rest.startsWith(STEP_GAP) ? rest.slice(STEP_GAP.length) : rest
}

/**
 * Ends an open run: its calls, tokens and cost, the transcript and the reply in the chat, in one write. A run that has ended
 * keeps everything. Stop, a failure, a shutdown and a restart all come here, so each leaves the same things behind.
 */
export async function finishRun(
  ingest: Pick<Ingest, 'submit'>,
  runId: string,
  end: RunEnd,
): Promise<void> {
  await ingest.submit({
    source: 'score:runs',
    identity: `score:${runId}:end`,
    apply({ sqlite, now }) {
      const run = readRun(sqlite, runId)
      if (runLifecycle.isTerminal(run.status)) return []
      sqlite
        .prepare(
          `UPDATE model_calls SET outcome = ?, error_code = ?, ended_at = ? WHERE run_id = ? AND outcome = 'started'`,
        )
        .run(end.status === 'cancelled' ? 'cancelled' : 'failed', end.code, now, runId)
      endUnknown(sqlite, runId, TOOL_CUT[end.status], now)
      const drafts: DomainEventDraft[] = closeRunQuestions(sqlite, runId, now)
      drafts.push(...endHelpersOf(sqlite, { runId, agentId: run.profile }, now))
      let reply = replyOf(sqlite, runId)
      if (reply === null || lastCallCut(sqlite, runId)) {
        // Of a call that wasn't committed, what the person has read is what the model said. It comes from the chat, also when
        // the turn was only stopped, because the chat's redaction knows a key that was cut in the middle better than ours does.
        const shown = shownText(sqlite, runId, now)
        drafts.push(...shown.drafts)
        const partial = afterReply(shown.text, reply ?? '')
        if (partial.trim()) {
          reply = (reply ?? '') + (reply?.trim() ? STEP_GAP : '') + partial
          const own = sqlite
            .prepare(
              // Its own session: a helper of it has a user entry too.
              `SELECT e.agent_id AS agentId, e.session_id AS sessionId, e.turn_id AS turnId
               FROM runs r JOIN score_entries e ON e.agent_id = r.profile AND e.session_id = r.session_id AND e.run_id = r.id
               WHERE r.id = ? AND e.role = 'user'`,
            )
            .get(runId) as { agentId: string; sessionId: string; turnId: string } | undefined
          if (own) addEntry(sqlite, { ...own, runId, role: 'assistant', text: partial }, now)
        }
      }
      const reason = reasonOf(end)
      const failed = end.status === 'failed' || end.status === 'interrupted'
      setRun(sqlite, runId, now, {
        ...totalsOf(sqlite, runId),
        status: end.status,
        ended_at: now,
        output: reply === null ? null : redactBounded(reply, OUTPUT_BYTES),
        error: failed ? reason : null,
      })
      // After the run's own end: the cards say what it was.
      drafts.push(...closeRunApprovals(sqlite, runId, now))
      // A step of a workflow is judged by its whole reply. A stopped run has none that counts.
      if (end.status === 'completed' || end.status === 'failed')
        recordRunResult(sqlite, runId, reply, now)
      const unread = reply !== null && picturesOf(sqlite, { runId }) !== 'none'
      // The reason first: by its beginning the chat knows a reply that failed, and offers Retry.
      const notice = [
        reason,
        madeSummary(sqlite, runId) ? SUMMARISED : null,
        leftOut(end.leftOutTurns),
        unread ? PICTURES_NOT_READ : null,
      ].filter((line) => line !== null)
      return [
        ...drafts,
        runDraft(sqlite, runId),
        ...completeRunMessage(sqlite, runId, now, {
          status: end.status,
          // In a room that routes by @mention; elsewhere the hand-off tools do it.
          handoffs: end.status === 'completed' && joinsRooms(sqlite, run.profile),
          output: reply,
          reply,
          mayBeCut: true,
          ...(notice.length ? { notice: notice.join('\n\n') } : {}),
        }),
      ]
    },
  })
}
