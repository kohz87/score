import type { AgentSummary, Message } from '@score/contract'
import { agentDisplayName } from '../bold-agents.ts'

// What a message says, who wrote it, and what may be done with it (moved from BoldMessage.tsx, unchanged but for
// isCardPointer).
export function messageText(message: Message) {
  return message.parts.flatMap((part) => (part.kind === 'text' ? [part.text] : [])).join('\n\n')
}

/** Every part is an approval whose card is drawn in the conversation (`approvalPointerIds`). */
export function isCardPointer(message: Message, approvalPointerIds?: ReadonlySet<string>) {
  return (
    !message.streaming &&
    message.parts.length > 0 &&
    message.parts.every(
      (part) => part.kind === 'approval' && approvalPointerIds?.has(part.approvalId),
    )
  )
}

export function authorName(message: Message, agents: AgentSummary[]) {
  if (message.author.kind === 'you') return 'You'
  const { agentId: id, name } = message.author
  const agent = agents.find((item) => item.id === id)
  return agent ? agentDisplayName(agent) : (name ?? id)
}

export function atOrAfter(message: Message, anchor: Message) {
  return (
    message.createdAt > anchor.createdAt ||
    (message.createdAt === anchor.createdAt && message.id >= anchor.id)
  )
}

/**
 * Retry is offered on an agent reply that answers the person: the server's `retryable` when it sends one (3.5.0), else
 * walking back over the job's agent-authored messages, the first other message is the person's own. (The server refuses an agent-to-agent hand-off or a step of a recipe.) Pass
 * the job's whole, oldest-first list, not a filtered one, so a filter or a pending delete never changes the answer.
 */
export function retryableIds(messages: Message[]): Set<string> {
  const ids = new Set<string>()
  const lastOther = new Map<string, Message['author']['kind']>()
  for (const message of messages) {
    const job = message.jobId ?? ''
    if (message.author.kind === 'agent') {
      // Score's own line about a goal: no agent said it, so none can say it again.
      if (message.parts.some(({ kind }) => kind === 'goal_note')) continue
      // The turn is asked again on the part it ended in. That one may be hidden: then this one can't be, as the server says.
      if (message.goesOn) continue
      // The server says (3.5.0); older messages fall back to the walk.
      if (message.retryable ?? lastOther.get(job) === 'you') ids.add(message.id)
    } else lastOther.set(job, message.author.kind)
  }
  return ids
}
