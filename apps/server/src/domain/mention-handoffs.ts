import type { DatabaseSync } from 'node:sqlite'
import { ACTION_NAMES, type ExchangePauseReason, type MessagePart } from '@score/contract'
import { agentAdmits } from './agent-lifecycle.ts'
import { roomMembers } from './exchanges/actions.ts'
import { jobLimitFor } from './exchanges/budget.ts'
import { rulesFor } from './main-agent/rules.ts'
import { reserveMessageRun, type MessageRun } from './message-runs-turns.ts'
import { mentionedOutsiders } from './not-in-room.ts'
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
 * talk (decision 197); the second says so under the reply. A mention passes no gate, so the main agent's rule for giving work out
 * is asked here: with “Ask me” nobody could be asked, and the person mentions the agent themselves.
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
  const here = roomMembers(sqlite, mapping.room_id)
  const outside = mentionedOutsiders(sqlite, mapping.room_id, mentions, mapping.job_id)
  for (const agentId of handoffTargets(mapping.agent_id, mentions)) {
    if (!here.includes(agentId) || !agentAdmits(sqlite, agentId)) continue
    const rule = rulesFor(sqlite, mapping.agent_id)?.give ?? 'do'
    if (rule !== 'do')
      return [
        ...outside,
        {
          kind: 'text',
          text: `Not handed on to @${agentId}: your rule for “${ACTION_NAMES.give}” is “${rule === 'ask' ? 'Ask me' : 'Never'}”.`,
        },
      ]
    // Before each one: those queued a moment ago count too.
    const limit = mapping.job_id ? jobLimitFor(sqlite, mapping.job_id) : null
    if (limit)
      return [
        ...outside,
        { kind: 'text', text: `Not handed on to @${agentId}: ${REACHED[limit] ?? limit}.` },
      ]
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
  return outside
}
