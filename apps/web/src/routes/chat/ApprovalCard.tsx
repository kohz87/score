import type { Approval, ApprovalChoice } from '@score/contract'
import { useQueryClient } from '@tanstack/react-query'
import { useRef, useState } from 'react'
import { useArrival } from '../../motion/Arrival.tsx'
import { useStreamQuery } from '../../data/query-client.ts'
import { sendAnswer, useAnswers } from './approval-answers.ts'
import type { ListPress } from './approval-list-model.ts'
import { useRequests } from './approval-by-id.ts'
import { agentsQuery } from './queries.ts'
import { agentDisplayName } from '../../bold/bold-agents.ts'
import { requestState } from '../../bold/room/approval-queue.ts'
import { RequestLines } from '../../bold/room/RequestLines.tsx'
import { approvalChip } from '../../live/resolved.ts'
import { ResolvedChip } from '../../live/ResolvedChip.tsx'
import { ScoreApprovalCard } from './ApprovalPlace.tsx'
import { isScoreApproval } from './score-approval-model.ts'

// The one line that says how this approval ended up, or null while it is still open.
export function approvalOutcome(approval: Approval): string | null {
  if (approval.delivery === 'intent' || approval.delivery === 'delivering') return 'Sending…'
  return approvalChip(approval)?.text ?? null
}

/** Where a pending approval outside Score must be answered (the bold room shows the same note). */
export function whereToAnswer(approval: Approval) {
  // A Score agent's question is answered on its card; one that is over says why.
  if (isScoreApproval(approval)) return null
  if (approval.origin === 'kanban')
    return <p className="chat-approval-note">Answer this in Hermes where the task was created.</p>
  if (approval.origin === 'gateway')
    return <p className="chat-approval-note">Answer it in the chat app the agent asked in.</p>
  return <p className="chat-approval-note">This approval can only be answered in Hermes.</p>
}

// The agent's name as the person knows it; the id only while the agents list is still loading.
const displayName = (agents: readonly { id: string; name: string }[], agentId: string) => {
  const agent = agents.find((item) => item.id === agentId)
  return agent ? agentDisplayName(agent) : agentId
}

/**
 * The one way every card answers a request (chat, Needs you, Screens, Now): one POST with an idempotency key. Where the
 * answer stands is kept outside the card, which may be gone by the time it is refused.
 */
export function useApprovalDecision(approvalId: string, shown?: Approval) {
  const client = useQueryClient()
  const answer = useAnswers().get(approvalId)
  return {
    posted: answer?.state === 'answered' ? answer.result : null,
    busy: answer?.state === 'sending',
    error: answer?.state === 'failed' ? answer.reason : null,
    decide: (choice: ApprovalChoice, list?: ListPress) =>
      sendAnswer(client, approvalId, shown, choice, list),
  }
}

export function ApprovalCard({ approvalId }: { approvalId: string }) {
  const known = useRequests([approvalId]).get(approvalId)!
  const approval = typeof known === 'string' ? undefined : known
  const [more, setMore] = useState(false)
  const agents = useStreamQuery(agentsQuery).data ?? []
  const answering = useApprovalDecision(approvalId, approval)
  const { busy, error, decide: submit } = answering
  const card = useRef<HTMLDivElement>(null)
  // Only a question that still waits for the person arrives with motion; a decided one in the history just sits.
  useArrival(
    card,
    approval && approval.actionable && approvalOutcome(approval) === null
      ? `approval-${approval.id}`
      : null,
  )
  if (!approval) {
    return (
      <div className="chat-approval chat-approval--done" role="status" data-protected="flex">
        <span>
          {known === 'loading'
            ? 'Loading approval…'
            : known === 'unread'
              ? 'This approval can’t be shown here. Reload to see it.'
              : known === 'error'
                ? 'Couldn’t load this approval.'
                : 'This approval is no longer available.'}
        </span>
      </div>
    )
  }
  // One that is over leaves a quiet line, or nothing when it was allowed, wherever it is drawn (RT.U1-20).
  if (['allowed', 'refused', 'ended'].includes(requestState(approval)))
    return <RequestLines requests={[approval]} agents={agents} />
  const outcome = approvalOutcome(approval)
  const chip = approvalChip(approval)
  const open = approval.actionable && outcome === null && !busy
  const retrying = approval.actionable && approval.delivery === 'failed'
  async function decide(choice: ApprovalChoice) {
    setMore(false)
    await submit(choice)
  }
  const showButtons = approval.actionable && (outcome === null || retrying)
  if (isScoreApproval(approval))
    return (
      <ScoreApprovalCard
        cardRef={card}
        className="chat-approval"
        label={`Approval: ${approval.title}`}
        approval={approval}
        answering={answering}
        agentName={displayName(agents, approval.agentId)}
      />
    )
  return (
    <div
      ref={card}
      data-protected="flex"
      className={`chat-approval${showButtons || busy ? '' : ' chat-approval--done'}`}
      role="group"
      aria-label={`Approval: ${approval.title}`}
    >
      <div className="chat-approval-body">
        <span className="chat-approval-title">
          {approval.subagentId
            ? `A subagent of ${displayName(agents, approval.agentId)} wants to run this`
            : approval.title}
        </span>
        {approval.command && <code className="chat-approval-command">{approval.command}</code>}
        {approval.description && approval.description !== approval.title && (
          <span className="chat-approval-description">{approval.description}</span>
        )}
        {!approval.actionable && outcome === null && whereToAnswer(approval)}
        {(outcome !== null || busy) && (
          <span className="chat-approval-outcome" role="status">
            {!busy && chip ? <ResolvedChip chip={chip} /> : busy ? 'Sending…' : outcome}
          </span>
        )}
        {retrying && (
          <span className="chat-approval-note">Couldn’t deliver your answer. Try again.</span>
        )}
        {error && (
          <span className="chat-approval-note" role="alert">
            {error}
          </span>
        )}
      </div>
      {showButtons && (
        <div className="chat-approval-actions">
          {approval.choices.includes('once') && (
            <button type="button" disabled={!open && !retrying} onClick={() => void decide('once')}>
              Approve
            </button>
          )}
          {approval.choices.includes('deny') && (
            <button
              type="button"
              className="chat-approval-deny"
              disabled={!open && !retrying}
              onClick={() => void decide('deny')}
            >
              Deny
            </button>
          )}
          {(approval.choices.includes('session') || approval.choices.includes('always')) && (
            <div className="chat-approval-more">
              <button
                type="button"
                className="chat-approval-deny"
                aria-haspopup="menu"
                aria-expanded={more}
                disabled={!open && !retrying}
                onClick={() => setMore(!more)}
              >
                More
              </button>
              {more && (
                <ul role="menu" aria-label="More choices">
                  {approval.choices.includes('session') && (
                    <li role="none">
                      <button type="button" role="menuitem" onClick={() => void decide('session')}>
                        Approve for this session
                      </button>
                    </li>
                  )}
                  {approval.choices.includes('always') && (
                    <li role="none">
                      <button type="button" role="menuitem" onClick={() => void decide('always')}>
                        Always allow this
                      </button>
                    </li>
                  )}
                </ul>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
