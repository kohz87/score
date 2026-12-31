import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { HttpError } from '../../errors.ts'
import type { DomainEventDraft } from '../../hub/ingest.ts'
import { roomMembers } from './actions.ts'
import { hold } from './budget.ts'
import { newestPart } from '../reply-parts.ts'
import { jobState } from './job-state.ts'
import { askedTogether } from './asked-together.ts'
import {
  exchangeRow,
  jobEvent,
  latestMessage,
  OPEN_EXCHANGE,
  updateExchange,
  updateJob,
  type ExchangeRow,
} from './store.ts'

/**
 * Stops exchanges and their open children: queued turns end, running ones are marked stopped (their actions are
 * dropped when they complete) and returned for the caller to stop through the port; a lead's deciding turn goes too.
 * An exchange that was waiting on the answer to a stopped question is handed to the person.
 */
export function stopExchanges(
  sqlite: DatabaseSync,
  ids: string[],
  reason: string,
  now: string,
): { drafts: DomainEventDraft[]; running: { agentId: string; runId: string }[] } {
  const drafts: DomainEventDraft[] = []
  const running: { agentId: string; runId: string }[] = []
  const stopping = new Set<string>()
  const queue = [...ids]
  for (let id = queue.shift(); id; id = queue.shift()) {
    const exchange = exchangeRow(sqlite, id)
    if (!exchange || stopping.has(id)) continue
    stopping.add(id)
    for (const child of sqlite
      .prepare(`SELECT id FROM exchanges WHERE parent_id = ? AND ${OPEN_EXCHANGE}`)
      .all(id) as { id: string }[])
      queue.push(child.id)
    if (['done', 'stopped'].includes(exchange.state)) continue
    const turns = z
      .array(TurnToStopSchema)
      .parse(
        sqlite
          .prepare(
            "SELECT turn_id, state, run_id, agent_id FROM message_runs WHERE (exchange_id = ? OR turn_id = ?) AND state IN ('pending', 'active')",
          )
          .all(id, exchange.decider_turn_id ?? ''),
      )
    running.push(...stopTurns(sqlite, turns, now))
    drafts.push(
      ...updateExchange(
        sqlite,
        id,
        {
          state: 'stopped',
          ended_reason: reason,
          pause_reason: null,
          held: null,
          decider_turn_id: null,
        },
        now,
      ),
    )
  }
  // A question stopped under an exchange that waited on its answer: the asker goes on without it, or the person stops it.
  for (const id of stopping) {
    const child = exchangeRow(sqlite, id)!
    const parent = child.parent_id ? exchangeRow(sqlite, child.parent_id) : null
    if (
      child.kind !== 'ask' ||
      !parent ||
      // Others were asked with it: the asker hears of them all together (`tellAsker`).
      askedTogether(sqlite, id).some((one) => !stopping.has(one.id)) ||
      stopping.has(parent.id) ||
      parent.state !== 'waiting_on_agent' ||
      parent.to_agent_id !== child.from_agent_id
    )
      continue
    const message = latestMessage(sqlite, parent.job_id)
    sqlite.prepare("UPDATE exchanges SET state = 'live' WHERE id = ?").run(parent.id)
    drafts.push(
      ...hold(
        sqlite,
        parent.id,
        'question_stopped',
        {
          agentId: child.from_agent_id,
          input: `Your question to ${child.to_agent_id} was stopped. Go on without the answer.`,
          parentMessageId: message,
          chainId: message,
          fromAgentId: null,
          roomId: parent.room_id,
          agents: roomMembers(sqlite, parent.room_id),
          exchangeId: parent.id,
        },
        now,
        `the question to ${child.to_agent_id} was stopped`,
      ),
    )
  }
  return { drafts, running }
}

export const TurnToStopSchema = z.object({
  turn_id: z.string(),
  state: z.string(),
  run_id: z.string().nullable(),
  agent_id: z.string(),
})
type TurnToStop = z.infer<typeof TurnToStopSchema>

/** Ends queued turns and marks running ones stopped; returns the running ones for the port to stop. */
export function stopTurns(
  sqlite: DatabaseSync,
  turns: TurnToStop[],
  now: string,
): { agentId: string; runId: string }[] {
  const running: { agentId: string; runId: string }[] = []
  for (const turn of turns) {
    if (turn.state === 'active') {
      sqlite
        .prepare('UPDATE message_runs SET stop_requested_at = ? WHERE turn_id = ?')
        .run(now, turn.turn_id)
      if (turn.run_id) running.push({ agentId: turn.agent_id, runId: turn.run_id })
    } else
      sqlite
        .prepare("UPDATE message_runs SET state = 'failed' WHERE turn_id = ? AND state = 'pending'")
        .run(turn.turn_id)
  }
  return running
}

/** Stops the lead's turn deciding this pause, when there is one: the person decided first. */
export function stopDecider(sqlite: DatabaseSync, exchange: ExchangeRow, now: string) {
  if (!exchange.decider_turn_id) return []
  const deciding = z
    .array(TurnToStopSchema)
    .parse(
      sqlite
        .prepare(
          "SELECT turn_id, state, run_id, agent_id FROM message_runs WHERE turn_id = ? AND state IN ('pending', 'active')",
        )
        .all(exchange.decider_turn_id),
    )
  updateExchange(sqlite, exchange.id, { decider_turn_id: null }, now)
  return stopTurns(sqlite, deciding, now)
}

/**
 * Stops every queued and running turn of a job, whatever it belongs to. Each is marked stopped, so one that completes
 * before its engine hears the stop still routes nothing on.
 */
export function stopJobTurns(sqlite: DatabaseSync, jobId: string, now: string) {
  const turns = z
    .array(TurnToStopSchema)
    .parse(
      sqlite
        .prepare(
          "SELECT turn_id, state, run_id, agent_id FROM message_runs WHERE job_id = ? AND state IN ('pending', 'active')",
        )
        .all(jobId),
    )
  return stopTurns(sqlite, turns, now)
}

/** What the person wrote to this agent before they pressed Stop doesn't start by itself; its next turn is told of it as talk. */
function dropWaiting(
  sqlite: DatabaseSync,
  roomId: string,
  { agent_id, job_id }: z.infer<typeof ReplyRowSchema>,
): DomainEventDraft[] {
  if (!job_id) return []
  const { changes } = sqlite
    .prepare(
      `UPDATE message_runs SET state = 'failed' WHERE state = 'pending' AND room_id = ? AND job_id = ? AND agent_id = ?
         AND turn_id IN (SELECT turn_id FROM turn_messages)`,
    )
    .run(roomId, job_id, agent_id)
  return changes ? jobEvent(sqlite, job_id) : []
}

const ReplyRowSchema = TurnToStopSchema.extend({
  job_id: z.string().nullable(),
  exchange_id: z.string().nullable(),
})
/** Set by the first Stop of a reply that goes on for a while after it. */
const StopAskedSchema = z.object({ stop_requested_at: z.string().nullable() })

/**
 * Stop on one reply. It ends the talk whichever side wins: a reply still being written is marked before its engine is asked,
 * so it hands nothing on even when it completes first; one that finished a moment ago has what it set off stopped instead.
 */
export function stopReply(
  sqlite: DatabaseSync,
  { roomId, messageId: pressed }: { roomId: string; messageId: string },
  now: string,
): { drafts: DomainEventDraft[]; running: { agentId: string; runId: string }[] } {
  // A page that hasn't heard yet that the reply goes on below asks for the part above.
  const messageId = newestPart(sqlite, pressed)
  const found = sqlite
    .prepare(
      `SELECT mr.turn_id, mr.state, mr.run_id, mr.agent_id, mr.job_id, mr.exchange_id, mr.stop_requested_at
       FROM message_runs mr JOIN messages m ON m.id = mr.message_id
       WHERE mr.message_id = ? AND mr.room_id = ? AND m.deleted_at IS NULL`,
    )
    .get(messageId, roomId)
  if (!found) throw new HttpError(404, 'not_found', 'Couldn’t find that message.')
  const reply = ReplyRowSchema.parse(found)
  // Pressed again while it ends: what was written since the first Stop is no part of it, and is answered.
  const isAgain = StopAskedSchema.parse(found).stop_requested_at !== null
  const waited = isAgain ? [] : dropWaiting(sqlite, roomId, reply)
  if (reply.state === 'active' && reply.run_id)
    return { drafts: waited, running: stopTurns(sqlite, [reply], now) }
  const after = z.array(ReplyRowSchema).parse(
    sqlite
      .prepare(
        `WITH RECURSIVE later(message_id) AS (
           SELECT ?1 UNION
           SELECT mr.message_id FROM message_runs mr JOIN later ON mr.parent_message_id = later.message_id
             WHERE mr.room_id = ?2 AND mr.orchestration_attempt_id IS NULL)
         SELECT turn_id, state, run_id, agent_id, job_id, exchange_id FROM message_runs
         WHERE message_id IN (SELECT message_id FROM later) AND message_id != ?1 AND state IN ('pending', 'active')`,
      )
      .all(messageId, roomId),
  )
  if (after.length === 0)
    throw new HttpError(409, 'conflict', 'This reply isn’t being written right now.')
  const exchanges = [...new Set(after.flatMap((turn) => turn.exchange_id ?? []))]
  const stopped = stopExchanges(sqlite, exchanges, 'stopped by you', now)
  const rest = after.filter((turn) => !stopped.running.some((run) => run.runId === turn.run_id))
  const running = [...stopped.running, ...stopTurns(sqlite, rest, now)]
  // Only a room that routes with exchanges keeps its jobs' state as turns end.
  const routed = sqlite
    .prepare("SELECT 1 FROM rooms WHERE id = ? AND routing = 'exchanges'")
    .get(roomId)
  const jobs = routed ? [...new Set(after.flatMap((turn) => turn.job_id ?? []))] : []
  return {
    drafts: [
      ...waited,
      ...stopped.drafts,
      ...jobs.flatMap((id) => updateJob(sqlite, id, { state: jobState(sqlite, id, '') }, now)),
    ],
    running,
  }
}
