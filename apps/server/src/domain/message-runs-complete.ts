import { isCodingRuntime } from '../engines/engine-of.ts'
import type { DatabaseSync } from 'node:sqlite'
import type { Message, MessagePart } from '@score/contract'
import { settleFolders } from './connector-sign-in/outside-files.ts'
import type { DomainEventDraft } from '../hub/ingest.ts'
import { redact, redactBounded } from '../redact.ts'
import { jobState, settleExchangeTurn } from './exchanges/apply.ts'
import { jobEvent, updateJob } from './exchanges/store.ts'
import { withPlainAnswer } from './exchanges/unasked-answer.ts'
import { handOn } from './mention-handoffs.ts'
import { activityParts, endedAbove, toolsSummary } from './message-runs-cards.ts'
import { clampReply, flushHeld, readPending } from './message-runs-stream.ts'
import { MessageRunSchema, type MessageRun } from './message-runs-turns.ts'
import { parsePlanSteps, planPart } from './plan.ts'
import { isLaterPart, olderParts, stepsOf } from './reply-parts.ts'
import { toolsIn } from './reply-split.ts'
import { messageFromRow, updateMessage } from './rooms.ts'
import { saidReply } from './said-reply.ts'
import { sanitizeSummaryText } from './room-summaries.ts'
import { runSpeedJson } from './run-speed.ts'
import { markStaleSummaries, visibleSummaries } from './summary-stale.ts'
import { closeIfAnswered } from './triggers/close-when-answered.ts'

function failureNotice(
  status: string,
  error: string | null | undefined,
  exitReason?: string | null,
): string {
  // Hermes 0.22.5 ends a turn that used up its tool-call budget with a summary and this reason (decision 128): not a
  // failure, the work just isn't finished.
  const steps = /^max_iterations_reached\((\d+)\/(\d+)\)$/.exec(exitReason ?? '')
  if (steps)
    return `I ran out of steps for this turn (${steps[2]} tool calls) before finishing. Send “continue” to keep going.`
  const detail = error ? `: ${redactBounded(error, 300)}` : ''
  if (status === 'cancelled') return 'This run was stopped.'
  if (status === 'interrupted') return `This run was interrupted${detail}`
  return `This run failed${detail}`
}

export function completeRunMessage(
  sqlite: DatabaseSync,
  runId: string,
  now: string,
  {
    output,
    handoffs: wantHandoffs = true,
    status = 'completed',
    error,
    reply,
    exitReason,
    notice,
    mayBeCut = false,
  }: {
    output?: string | null
    handoffs?: boolean
    status?: string
    error?: string | null
    /** Hermes' `turn_exit_reason` on a run that did not complete. */
    exitReason?: string | null
    /**
     * The eligible authoritative reply (7.7a v3 §5): when given, plans and hand-offs read only this text, never the
     * rest of what was streamed (commentary, earlier messages). `null` = there is none, so nothing is parsed.
     */
    reply?: string | null
    /** Score's own words under the reply, whatever the status; they take the place of the sentence made from `error`. */
    notice?: string
    /** See `flushHeld`: Score's own agents, whose transcript leaves out the same. Their `output` is the whole reply. */
    mayBeCut?: boolean
  } = {},
): DomainEventDraft[] {
  const value = sqlite.prepare('SELECT * FROM message_runs WHERE run_id = ?').get(runId)
  if (!value) return []
  const mapping = MessageRunSchema.parse(value)
  if (mapping.state !== 'active') return []
  // An orchestration attempt's reply is data for the executor: never a hand-off, never a plan (PLAN 7.5).
  const handoffs = wantHandoffs && !mapping.orchestration_attempt_id
  // Nothing can extend the held text any more.
  const lostHeld = readPending(mapping.pending).lost
  const drafts: DomainEventDraft[] = flushHeld(sqlite, mapping, now, { mayBeCut })
  const message = messageFromRow(
    sqlite.prepare('SELECT * FROM messages WHERE id = ?').get(mapping.message_id),
  )
  // Polling/recovery may only have the final output. Never duplicate text already streamed, but when streaming stopped
  // short (a restart, a lost replay) and the final output continues what was streamed, append the rest: plan parsing and
  // hand-offs below must see the whole reply ("… @reviewer please check" can come after the cut; audit 2026-10-08).
  if (output) {
    // An output that is the reply itself has its own limit (1 MB), and what is cut off here would be missing in the chat.
    const text = mayBeCut ? redact(output) : redactBounded(output, 8192)
    const streamed = message.parts
      .filter((part) => part.kind === 'text')
      .map((part) => part.text)
      .join('')
    // Held text lost to a restart leaves an interior gap, so the streamed text is no prefix of the output: the
    // authoritative output then replaces it (hand-offs after the gap would otherwise be missed). Without a
    // known loss a differing output is just a different summary and the streamed text stays.
    const saidAbove = isSaidAbove(sqlite, message.id, text)
    if (
      lostHeld &&
      !saidAbove &&
      streamed &&
      !text.startsWith(streamed) &&
      !streamed.startsWith(text)
    )
      message.parts = [
        { kind: 'text', text },
        ...message.parts.filter((part) => part.kind !== 'text'),
      ]
    const rest = clampReply(
      sqlite,
      mapping,
      !streamed
        ? saidAbove
          ? ''
          : text
        : text.startsWith(streamed)
          ? text.slice(streamed.length)
          : '',
    )
    if (rest) {
      drafts.push(...updateMessage(sqlite, mapping.room_id, message.id, rest, now))
      const last = message.parts.findLast((part) => part.kind === 'text')
      if (last?.kind === 'text') last.text += rest
      else message.parts.push({ kind: 'text', text: rest })
    }
  }
  // Each chunk was redacted as it settled; redact the whole text once more in case a pattern spans chunks.
  message.parts = message.parts.map((part) =>
    part.kind === 'text' ? { ...part, text: redact(part.text) } : part,
  )
  // The agent's own words, without what Score adds.
  const written = message.parts
    .flatMap((part) => (part.kind === 'text' ? [part.text] : []))
    .join('\n')
  // A run that did not complete would otherwise end as an empty or truncated bubble with no explanation.
  if (notice !== undefined || status !== 'completed')
    message.parts.push({ kind: 'text', text: notice ?? failureNotice(status, error, exitReason) })
  if (mapping.purpose === 'summary')
    return [...drafts, ...finishSummaryRun(sqlite, mapping, message, status, now)]
  drafts.push(...endedAbove(sqlite, mapping, { isOver: true }))
  const activity = activityParts(sqlite, runId, stepsOf(sqlite, message.id))
  message.parts = [...activity.parts, ...message.parts]
  // Past the card limit (or with no card at all) the compact summary stays, as it is for messages from before 5.25.
  const summary = toolsSummary(toolsIn(sqlite, runId, message.id))
  if (summary && (activity.overflow || !activity.parts.some((part) => part.kind === 'tool')))
    message.parts.push({ kind: 'tools', summary, runId })
  // A plan-first turn only proposes: the checklist becomes a plan part, and nothing is handed off until the
  // person presses Start plan.
  if (mapping.plan_first && !mapping.orchestration_attempt_id) {
    const text =
      reply !== undefined
        ? redact(reply ?? '')
        : message.parts
            .filter((part) => part.kind === 'text')
            .map((part) => part.text)
            .join('\n')
    const plan = planPart(mapping.chain_id, parsePlanSteps(text, mapping.agents), now)
    if (plan) message.parts.push(plan)
    // In an exchanges room the planner's turn acted on nothing (it never gets a capability, so there is no xtc_hash
    // to clear here), and the job stops showing it as working.
    if (exchangeRoom(sqlite, mapping) && mapping.job_id) {
      drafts.push(
        ...updateJob(
          sqlite,
          mapping.job_id,
          { state: jobState(sqlite, mapping.job_id, mapping.turn_id) },
          now,
        ),
      )
      // 3.39.0 (decision 187): a plan waits for Start plan; a completed reply without one is an answer.
      if (!plan && status === 'completed')
        drafts.push(...closeIfAnswered(sqlite, mapping.job_id, mapping.turn_id, now))
    }
  } else if (exchangeRoom(sqlite, mapping)) {
    // Agent actions route the work here; a prose @mention hands nothing off (PLAN 11.1b).
    const text =
      reply !== undefined
        ? redact(reply ?? '')
        : message.parts
            .filter((part) => part.kind === 'text')
            .map((part) => redact(part.text))
            .join('\n')
    // Who asked for the work hears also what stands above a message that was read meanwhile.
    const said =
      status === 'completed' && isLaterPart(sqlite, message.id)
        ? saidReply(sqlite, message.id, text.trim() ? text : written)
        : { last: text, above: '' }
    const settled = settleExchangeTurn(
      sqlite,
      mapping,
      message.id,
      { status, reply: text, said, coding: codingRun(sqlite, runId) },
      now,
    )
    const plain = settled.unasked ? withPlainAnswer(message.parts) : null
    message.parts = plain ?? message.parts
    message.parts.push(...settled.notices.filter((one) => !plain || one !== settled.unasked))
    drafts.push(...settled.drafts)
  } else if (handoffs) {
    const text =
      reply !== undefined
        ? redact(reply ?? '')
        : message.parts
            .filter((part) => part.kind === 'text')
            .map((part) => redact(part.text))
            .join('\n')
    if (status === 'completed' && codingRun(sqlite, runId))
      message.parts = withPlainAnswer(message.parts) ?? message.parts
    message.parts.push(...handOn(sqlite, mapping, message.id, text, now))
  }
  // What was read last must not look as if nobody saw it.
  if (
    isLaterPart(sqlite, message.id) &&
    !message.parts.some((part) => part.kind === 'text' && part.text.trim() !== '')
  )
    message.parts.push({ kind: 'notice', code: 'work_back', text: READ_ONLY })
  sqlite
    .prepare('UPDATE messages SET parts = ?, speed = ? WHERE id = ?')
    .run(
      JSON.stringify(message.parts),
      status === 'completed' ? runSpeedJson(sqlite, runId) : null,
      message.id,
    )
  sqlite.prepare("UPDATE message_runs SET state = 'completed' WHERE message_id = ?").run(message.id)
  // At once, so that nothing which anybody changes later is taken for this work's.
  settleFolders(sqlite)
  return [
    ...drafts,
    ...updateMessage(sqlite, mapping.room_id, message.id, null, now),
    // Who is busy in the job changed (PLAN 11.2).
    ...(mapping.job_id ? jobEvent(sqlite, mapping.job_id) : []),
  ]
}

const READ_ONLY = 'The agent read this and wrote nothing more.'

/** The program's last words can stand above the message that it read after them. They may be cut at their end. */
function isSaidAbove(sqlite: DatabaseSync, messageId: string, output: string): boolean {
  const start = output.trim().slice(0, 4000)
  return olderParts(sqlite, messageId).some(({ parts }) =>
    parts.some((part) => part.kind === 'text' && part.text.includes(start)),
  )
}

/** A turn of a room that routes with exchanges (orchestration attempts never do: their executor routes them). */
export function exchangeRoom(sqlite: DatabaseSync, mapping: MessageRun): boolean {
  if (mapping.orchestration_attempt_id) return false
  const row = sqlite.prepare('SELECT routing FROM rooms WHERE id = ?').get(mapping.room_id) as
    { routing: string } | undefined
  return row?.routing === 'exchanges'
}

/** A coding agent's run: it routes with one `score-action` block instead of tools. */
function codingRun(sqlite: DatabaseSync, runId: string): boolean {
  const row = sqlite.prepare('SELECT runtime FROM runs WHERE id = ?').get(runId) as
    { runtime: string } | undefined
  return isCodingRuntime(row?.runtime)
}

/**
 * The summary run's reply becomes a `summary` part: text only, no tool cards, no hand-offs, no plan. An older summary
 * of the room is replaced by it. A run that failed or came back empty leaves a short text notice instead.
 */
function finishSummaryRun(
  sqlite: DatabaseSync,
  mapping: MessageRun,
  message: Message,
  status: string,
  now: string,
): DomainEventDraft[] {
  const text = sanitizeSummaryText(
    message.parts
      .filter((part) => part.kind === 'text')
      .map((part) => part.text)
      .join('\n'),
  )
  const ok = status === 'completed' && text.length > 0
  const parts: MessagePart[] = ok
    ? [{ kind: 'summary', coversUntil: mapping.parent_message_id, text }]
    : [
        {
          kind: 'text',
          text:
            status === 'completed'
              ? 'The summary came back empty.'
              : `The summary was not written. ${failureNotice(status, null)}`,
        },
      ]
  sqlite
    .prepare('UPDATE messages SET parts = ? WHERE id = ?')
    .run(JSON.stringify(parts), message.id)
  sqlite
    .prepare('UPDATE message_runs SET state = ? WHERE message_id = ?')
    .run(ok ? 'completed' : 'failed', message.id)
  const drafts: DomainEventDraft[] = []
  if (ok) {
    for (const older of visibleSummaries(sqlite, mapping.room_id, mapping.job_id ?? undefined)) {
      if (older.id === message.id) continue
      sqlite
        .prepare(
          'UPDATE messages SET deleted_at = ?, updated_at = ?, version = version + 1 WHERE id = ?',
        )
        .run(now, now, older.id)
      drafts.push({
        type: 'message.deleted',
        data: { roomId: mapping.room_id, messageId: older.id },
      })
    }
  }
  return [
    ...drafts,
    ...updateMessage(sqlite, mapping.room_id, message.id, null, now),
    ...markStaleSummaries(sqlite, mapping.room_id, now),
    ...(mapping.job_id ? jobEvent(sqlite, mapping.job_id) : []),
  ]
}
