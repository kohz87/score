import type { DatabaseSync } from 'node:sqlite'
import type { ExchangePauseReason, MessagePart } from '@score/contract'
import { agentAdmits } from './agent-lifecycle.ts'
import { jobLimitFor } from './exchanges/budget.ts'
import { reserveMessageRun, type MessageRun } from './message-runs-turns.ts'
import { parseMessage } from './parse.ts'
import { handoffTargets } from './routing.ts'

const REACHED: Partial<Record<ExchangePauseReason, string>> = {
  job_limit: 'the turn limit you set for this job is reached',
  subagent_total: 'the number of subagents you set for this job is reached',
  spend_cap: 'the spending cap you set for this job is reached',
  cost_unknown: 'a turn’s cost is unknown, so Score can’t check the spending cap you set',
}

/**
 * The hand-offs of a reply in a room that still routes by @mention. Only Stop and what the person set for the job end such a
 * talk (decision 197); the second says so under the reply.
 */
export function handOn(
  sqlite: DatabaseSync,
  mapping: MessageRun,
  messageId: string,
  text: string,
  now: string,
): MessagePart[] {
  if (mapping.stop_requested_at != null) return []
  const { mentions } = parseMessage(text, mapping.agents)
  for (const agentId of handoffTargets(mapping.agent_id, mentions)) {
    if (!agentAdmits(sqlite, agentId)) continue
    // Before each one: those queued a moment ago count too.
    const limit = mapping.job_id ? jobLimitFor(sqlite, mapping.job_id) : null
    if (limit)
      return [{ kind: 'text', text: `Not handed on to @${agentId}: ${REACHED[limit] ?? limit}.` }]
    reserveMessageRun(
      sqlite,
      {
        parentMessageId: messageId,
        roomId: mapping.room_id,
        agentId,
        chainId: mapping.chain_id,
        // Not a count: "an agent started it", as in exchanges.
        hop: 1,
        input: text,
        agents: mapping.agents,
        fromAgentId: mapping.agent_id,
      },
      now,
    )
  }
  return []
}
