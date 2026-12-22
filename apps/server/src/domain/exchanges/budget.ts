import { chosenSubagentTotalReached } from '../subagents.ts'
import type { DatabaseSync } from 'node:sqlite'
import { EXCHANGE_LIMITS, type ExchangePauseReason } from '@score/contract'
import { z } from 'zod'
import type { DomainEventDraft } from '../../hub/ingest.ts'
import { agentAdmits } from '../agent-lifecycle.ts'
import { reserveMessageRun } from '../message-runs.ts'
import { exchangeRow, jobRow, updateExchange, updateJob } from './store.ts'
import { turnsCounted } from './turn-limits.ts'

// Budgets and held turns (docs/briefs/11.1c-budgets.md). Before a job's agent-started turn is queued, the limits
// a person set are checked (turns, spend; no limit on turns by default, decision 197); a turn that may not be queued is held on an exchange
// with the reason, and the person decides. Turns the person starts never count.

export const HeldTurnSchema = z.object({
  agentId: z.string(),
  input: z.string(),
  parentMessageId: z.string(),
  chainId: z.string(),
  fromAgentId: z.string().nullable(),
  roomId: z.string(),
  agents: z.array(z.string()),
  /** The exchange the turn belongs to (null: an answer back to a turn the person started). */
  exchangeId: z.string().nullable(),
  /** The state the holding exchange goes back to when the turn is released. */
  resume: z.enum(['live', 'waiting_on_agent', 'done']),
  /** Agents whose turns were dropped while this one was held (3.5.0): shown on the pause card. */
  dropped: z.array(z.string()).max(8).optional(),
})
export type HeldTurn = z.infer<typeof HeldTurnSchema>

const count = (sqlite: DatabaseSync, sql: string, ...args: (string | number)[]) =>
  (sqlite.prepare(sql).get(...args) as { n: number }).n

/** The limit an exchange's next turn would cross (its own budget, then the job's), or null. */
export function limitFor(sqlite: DatabaseSync, exchangeId: string): ExchangePauseReason | null {
  const exchange = exchangeRow(sqlite, exchangeId)
  if (!exchange) return null
  if (exchange.turns_max !== null) {
    // Started turns are counted at admission; queued ones count too, so two queued turns can't both slip under.
    const queued = count(
      sqlite,
      "SELECT count(*) AS n FROM message_runs WHERE job_id = ? AND state = 'pending' AND exchange_id = ?",
      exchange.job_id,
      exchangeId,
    )
    if (exchange.turns_used + queued >= exchange.turns_max) return 'exchange_budget'
  }
  return jobLimitFor(sqlite, exchange.job_id)
}

/**
 * The job-wide limit a further agent-started turn would cross: the turn limit or the
 * spend cap a person set, or the subagent total a person set. Without a limit nothing is counted.
 */
export function jobLimitFor(sqlite: DatabaseSync, jobId: string): ExchangePauseReason | null {
  const job = jobRow(sqlite, jobId)
  if (!job) return null
  if (job.turns_max !== null && turnsCounted(sqlite, job, job.turns_max) >= job.turns_max)
    return 'job_limit'
  if (chosenSubagentTotalReached(sqlite, job.id)) return 'subagent_total'
  // The database keeps the total and when a cost was missing (0121), so a cap costs a long job no more than a short one.
  const cap = sqlite
    .prepare(
      `SELECT spend_cap_usd, spent_nanos, EXISTS (
         SELECT 1 FROM message_runs WHERE job_id = j.id AND cost_unknown_at > COALESCE(j.cost_unknown_accepted_at, '')
       ) AS unknown FROM jobs j WHERE id = ?`,
    )
    .get(job.id) as { spend_cap_usd: number | null; spent_nanos: number; unknown: number }
  if (cap.spend_cap_usd === null) return null
  if (cap.unknown) return 'cost_unknown'
  const settled = cap.spent_nanos / 1e9
  // Queued turns will run too: reserve for them as for the running ones, so parallel hand-offs can't all pass the cap.
  const running = count(
    sqlite,
    "SELECT count(*) AS n FROM message_runs WHERE job_id = ? AND state IN ('pending', 'active') AND purpose IS NULL",
    job.id,
  )
  const reserved = (running + 1) * EXCHANGE_LIMITS.turnEstimateUsd
  return settled + reserved > cap.spend_cap_usd ? 'spend_cap' : null
}

const BUDGET_REASONS: ExchangePauseReason[] = [
  'exchange_budget',
  'job_limit',
  'spend_cap',
  'cost_unknown',
  'subagent_total',
]

/**
 * Holds a turn on an exchange and hands the exchange to the person. The held turn remembers which state the exchange
 * goes back to (the one it had before this pause, kept across a pause that follows another).
 */
export function hold(
  sqlite: DatabaseSync,
  exchangeId: string,
  reason: ExchangePauseReason,
  held: Omit<HeldTurn, 'resume'> | null,
  now: string,
  endedReason: string | null = null,
  /** `release` re-holds the very turn it holds (checked again, or reassigned): that one may be replaced. */
  replacesHeld = false,
): DomainEventDraft[] {
  const exchange = exchangeRow(sqlite, exchangeId)
  if (!exchange) return []
  const earlier = heldTurn(sqlite, exchangeId)
  // The person hasn't answered the first hold yet: that turn and its reason stand (a held turn is never lost). A newer
  // turn that can't go on either is dropped, and the held turn records whose, so the pause card can say so (3.5.0).
  if (earlier && !replacesHeld) {
    if (!held) return []
    const dropped = [...new Set([...(earlier.dropped ?? []), held.agentId])].slice(-8)
    return updateExchange(
      sqlite,
      exchangeId,
      { held: JSON.stringify({ ...earlier, dropped }) },
      now,
    )
  }
  const resume: HeldTurn['resume'] =
    earlier?.resume ??
    (exchange.state === 'waiting_on_agent' || exchange.state === 'done' ? exchange.state : 'live')
  return [
    ...updateExchange(
      sqlite,
      exchangeId,
      {
        state: BUDGET_REASONS.includes(reason) ? 'paused_budget' : 'waiting_on_you',
        pause_reason: reason,
        held: held ? JSON.stringify({ ...held, resume }) : null,
        ended_reason: endedReason,
      },
      now,
    ),
    ...updateJob(sqlite, exchange.job_id, { state: 'waiting_on_you' }, now),
  ]
}

export function heldTurn(sqlite: DatabaseSync, exchangeId: string): HeldTurn | null {
  const held = exchangeRow(sqlite, exchangeId)?.held
  return held ? HeldTurnSchema.parse(JSON.parse(held)) : null
}

/**
 * Queues the held turn (to `agentId` when the person reassigned it, with `append` added to its input) and sets the
 * exchange back to the state it had. `check`: after the person raised one limit, the others still apply; a turn that
 * crosses one is held again with that reason. A held agent that can't take work any more is held as `unreachable`.
 */
export function release(
  sqlite: DatabaseSync,
  exchangeId: string,
  now: string,
  change: { agentId?: string; append?: string; check?: boolean } = {},
): DomainEventDraft[] {
  const exchange = exchangeRow(sqlite, exchangeId)
  const held = heldTurn(sqlite, exchangeId)
  if (!exchange || !held) throw new Error(`exchange ${exchangeId} holds no turn to release`)
  const agentId = change.agentId ?? held.agentId
  const { resume, ...again } = held
  if (!agentAdmits(sqlite, agentId))
    return hold(
      sqlite,
      exchangeId,
      'unreachable',
      { ...again, agentId },
      now,
      `${agentId} can't take work right now`,
      true,
    )
  if (change.check) {
    // Checked as if the exchange were going again, against the exchange the turn belongs to (or the job).
    const limit = held.exchangeId
      ? limitFor(sqlite, held.exchangeId)
      : jobLimitFor(sqlite, exchange.job_id)
    if (limit) return hold(sqlite, exchangeId, limit, { ...again, agentId }, now, null, true)
  }
  const drafts = updateExchange(
    sqlite,
    exchangeId,
    { state: resume, pause_reason: null, held: null, ended_reason: null, decider_turn_id: null },
    now,
  )
  reserveMessageRun(
    sqlite,
    {
      parentMessageId: held.parentMessageId,
      roomId: held.roomId,
      agentId,
      chainId: held.chainId,
      hop: 1,
      input: change.append ? `${held.input}\n\n${change.append}` : held.input,
      agents: held.agents,
      ...(held.fromAgentId ? { fromAgentId: held.fromAgentId } : {}),
      exchangeId: held.exchangeId,
      // A released turn is a new turn for that message, whatever was held or tried before.
      retryNonce: `release:${now}:${exchangeId}`,
    },
    now,
  )
  drafts.push(...updateJob(sqlite, exchange.job_id, { state: 'working' }, now))
  return drafts
}
