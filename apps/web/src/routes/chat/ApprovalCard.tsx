import { ApprovalSchema, type Approval, type ApprovalChoice } from '@score/contract'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { ApiError, apiFetch } from '../../data/api.ts'
import { useArrival } from '../../motion/Arrival.tsx'
import { useStream, useStreamQuery } from '../../data/query-client.ts'
import { agentsQuery, approvalsQuery } from './queries.ts'
import { agentDisplayName } from '../../bold/bold-agents.ts'
import { newId } from '../../data/ids.ts'
import { readApproval } from '../../data/unread-approvals.ts'
import { approvalChip, TOO_LATE } from '../../live/resolved.ts'
import { ResolvedChip } from '../../live/ResolvedChip.tsx'
import { pairingProblem } from '../../bold/bold-errors.ts'
import { ScoreApprovalParts } from './ApprovalPlace.tsx'
import { isScoreApproval } from './score-approval-model.ts'

function idempotencyKey() {
  return newId()
}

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

const approvalKey = (approvalId: string) => ['chat', 'approval', approvalId] as const

// The list only holds the newest approvals, so an older one is read by id and kept live from the stream.
function useApprovalById(approvalId: string, enabled: boolean) {
  const queryClient = useQueryClient()
  const stream = useStream()
  useEffect(
    () =>
      stream.subscribe((event) => {
        if (
          (event.type === 'approval.updated' || event.type === 'approval.requested') &&
          event.data.id === approvalId
        )
          queryClient.setQueryData(approvalKey(approvalId), event.data)
      }),
    [stream, queryClient, approvalId],
  )
  return useQuery({
    queryKey: approvalKey(approvalId),
    queryFn: async ({ signal }) =>
      // `unread`: this tab is older than the server and can't show it.
      readApproval(await apiFetch(`approvals/${encodeURIComponent(approvalId)}`, { signal })) ??
      ('unread' as const),
    enabled,
    retry: false,
  })
}

/** Refused because it is over, not because another answer is on its way: the refusal holds the approval as it is now. */
function tooLate(refused: ApiError): string | null {
  const now = ApprovalSchema.safeParse(refused.details).data
  return now && now.decision === null && now.status !== 'pending' ? TOO_LATE : null
}

// The one decision path for every approval card (Chat and Now): POST once with an idempotency key.
export function useApprovalDecision(approvalId: string, ofScore = false) {
  const [posted, setPosted] = useState<Approval | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  async function decide(choice: ApprovalChoice) {
    setBusy(true)
    setError(null)
    try {
      const result = ApprovalSchema.parse(
        await apiFetch(`approvals/${encodeURIComponent(approvalId)}/decision`, {
          method: 'POST',
          headers: { 'Idempotency-Key': idempotencyKey() },
          body: JSON.stringify({ choice }),
        }),
      )
      setPosted(result)
      return result
    } catch (caught) {
      setError(
        pairingProblem(caught) ??
          (ofScore && caught instanceof ApiError && caught.status === 409
            ? tooLate(caught)
            : null) ??
          (caught instanceof ApiError ? caught.message : 'Couldn’t send your answer. Try again.'),
      )
      return null
    } finally {
      setBusy(false)
    }
  }
  return { posted, busy, error, decide }
}

export function ApprovalCard({ approvalId }: { approvalId: string }) {
  const { data, status } = useStreamQuery(approvalsQuery)
  const listed = data?.find((item) => item.id === approvalId)
  const [more, setMore] = useState(false)
  const byId = useApprovalById(approvalId, status === 'success' && !listed)
  const agents = useStreamQuery(agentsQuery).data ?? []
  const unread = !listed && byId.data === 'unread'
  const known = listed ?? (byId.data === 'unread' ? undefined : byId.data)
  const {
    posted,
    busy,
    error,
    decide: submit,
  } = useApprovalDecision(approvalId, known !== undefined && isScoreApproval(known))
  // The POST response is fresher than the list until the stream catches up.
  const approval = posted && (!known || known.delivery === 'none') ? posted : known
  const card = useRef<HTMLDivElement>(null)
  // Only a question that still waits for the person arrives with motion; a decided one in the history just sits.
  useArrival(
    card,
    approval && approval.actionable && approvalOutcome(approval) === null
      ? `approval-${approval.id}`
      : null,
  )
  if (!approval) {
    const loading = status === 'pending' || byId.isLoading
    const notFound = byId.error instanceof ApiError && byId.error.status === 404
    return (
      <div className="chat-approval chat-approval--done" role="status" data-protected="flex">
        <span>
          {loading
            ? 'Loading approval…'
            : unread
              ? 'This approval can’t be shown here. Reload to see it.'
              : status === 'error' || (byId.isError && !notFound)
                ? 'Couldn’t load this approval.'
                : 'This approval is no longer available.'}
        </span>
      </div>
    )
  }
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
      <div
        ref={card}
        data-protected="flex"
        className={`chat-approval score-approval${showButtons || busy ? '' : ' chat-approval--done'}`}
        role="group"
        aria-label={`Approval: ${approval.title}`}
      >
        <ScoreApprovalParts
          approval={approval}
          agentName={displayName(agents, approval.agentId)}
          busy={busy}
          error={error}
          decide={submit}
        />
      </div>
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
