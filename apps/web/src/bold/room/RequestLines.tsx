import type { AgentSummary, Approval } from '@score/contract'
import type { KnownRequest } from '../../routes/chat/approval-by-id.ts'
import { agentDisplayName } from '../bold-agents.ts'
import { answeredAt, answerWords, foldWords, leavesLine, lineWords } from './approval-lines.ts'
import { ListResult } from '../../routes/chat/ApprovalList.tsx'
import { tellsProgress } from '../../routes/chat/approval-list-model.ts'
import { requestState, shortCommand } from './approval-queue.ts'
import './request-lines.css'

const when = (iso: string) =>
  new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })

const nameOf = (approval: Approval, agents: AgentSummary[]) => {
  const agent = agents.find((item) => item.id === approval.agentId)
  const name = agent ? agentDisplayName(agent) : approval.agentId
  return approval.subagentId ? `a subagent of ${name}` : name
}

/** The whole of one request that is over: the command, who answered and when, and why the agent asked. */
export function RequestRecord({
  approval,
  agents,
}: {
  approval: Approval
  agents: AgentSummary[]
}) {
  const at = answeredAt(approval)
  return (
    <div className="bold-request-record" data-request={approval.id}>
      <code>{approval.command || approval.title}</code>
      <span>
        {answerWords(approval)}
        {at && (
          <>
            {' · '}
            <time dateTime={at}>{when(at)}</time>
          </>
        )}
      </span>
      <span>
        Asked by {nameOf(approval, agents)} ·{' '}
        <time dateTime={approval.createdAt}>{when(approval.createdAt)}</time>
      </span>
      {approval.description && approval.description !== approval.command && (
        <span>Why it asked: {approval.description}</span>
      )}
    </div>
  )
}

const UNSHOWN = {
  unread: 'A request can’t be shown here. Reload to see it.',
  gone: 'A request is no longer available.',
  error: 'Couldn’t load a request.',
} as const

/**
 * RT.U1-20: what the requests of one place in the chat leave behind. One quiet line for a refused or ended one, one that
 * opens for several, how far an allowed list is, nothing for any other allowed one and nothing for one that still waits (its card is in the queue).
 */
export function RequestLines({
  requests,
  agents,
}: {
  requests: readonly KnownRequest[]
  agents: AgentSummary[]
}) {
  const over = requests.filter(
    (item): item is Approval => typeof item !== 'string' && leavesLine(item),
  )
  // An allowed list says how far it is, in the place where it was allowed.
  const lists = requests.filter(
    (item): item is Approval =>
      typeof item !== 'string' && requestState(item) === 'allowed' && tellsProgress(item),
  )
  const unshown = (['unread', 'gone', 'error'] as const).filter((why) => requests.includes(why))
  const [first] = over
  return (
    <>
      {lists.map((approval) => (
        <ListResult key={approval.id} approval={approval} />
      ))}
      {first && (
        <details
          className="bold-request-note"
          // At the end of the chat it would open under the message box.
          onToggle={({ currentTarget }) => {
            if (currentTarget.open) currentTarget.scrollIntoView?.({ block: 'nearest' })
          }}
        >
          <summary>
            {over.length > 1 ? (
              foldWords(over)
            ) : (
              <>
                {lineWords(first, nameOf(first, agents))} <code>{shortCommand(first)}</code>
              </>
            )}
          </summary>
          {over.map((approval) => (
            <RequestRecord key={approval.id} approval={approval} agents={agents} />
          ))}
        </details>
      )}
      {unshown.map((why) => (
        <p key={why} className="bold-request-note" role="note">
          {UNSHOWN[why]}
        </p>
      ))}
    </>
  )
}
